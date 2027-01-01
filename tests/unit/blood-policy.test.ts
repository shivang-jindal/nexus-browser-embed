import { describe, it, expect } from "vitest";
import {
  buildBloodArgs,
  isNonPublicAddress,
  isPrivateIpv4Literal,
  scrubbedBloodEnv,
  validateBloodUrl,
} from "../../packages/main/src/services/blood-policy";

/**
 * The Blood policy is the security boundary for the headless engine: an
 * unaudited, pre-alpha browser must only ever see public http(s) addresses,
 * with no credentials, no shell, and no inherited secrets. These tests pin
 * that boundary so a future "just let it fetch localhost" change has to argue
 * with them explicitly.
 */

describe("validateBloodUrl", () => {
  it("accepts ordinary public http(s) addresses and normalizes them", () => {
    expect(validateBloodUrl("https://example.com/a?b=1")).toEqual({
      ok: true,
      url: "https://example.com/a?b=1",
    });
    expect(validateBloodUrl("  http://sub.example.co.uk/path  ").ok).toBe(true);
  });

  it("refuses every non-http(s) scheme, including internal pages", () => {
    for (const url of [
      "javascript:alert(1)",
      "data:text/html,<h1>x</h1>",
      "file:///etc/passwd",
      "blob:https://example.com/id",
      "nexus://bookmarks",
      "ftp://example.com/file",
      "ws://example.com/socket",
      "//example.com/no-scheme",
    ]) {
      const verdict = validateBloodUrl(url);
      expect(verdict.ok, url).toBe(false);
    }
  });

  it("refuses embedded credentials - a preview never carries a secret", () => {
    expect(validateBloodUrl("https://user:pass@example.com").ok).toBe(false);
    expect(validateBloodUrl("https://user@example.com").ok).toBe(false);
  });

  it("refuses loopback, private, and local hosts", () => {
    for (const url of [
      "http://localhost:5173/",
      "http://127.0.0.1/admin",
      "http://192.168.1.5/router",
      "http://10.0.0.2/",
      "http://172.16.0.9/",
      "http://[::1]/",
      "http://printer.local/",
      "http://nas.internal/",
    ]) {
      expect(validateBloodUrl(url).ok, url).toBe(false);
    }
  });

  it("refuses empty, whitespace-bearing, and over-long input", () => {
    expect(validateBloodUrl("").ok).toBe(false);
    expect(validateBloodUrl("   ").ok).toBe(false);
    expect(validateBloodUrl("https://exa mple.com").ok).toBe(false);
    expect(validateBloodUrl(`https://example.com/${"a".repeat(5000)}`).ok).toBe(false);
  });
});

describe("private address literals", () => {
  it("classifies RFC1918, loopback, and link-local ranges", () => {
    expect(isPrivateIpv4Literal("127.0.0.1")).toBe(true);
    expect(isPrivateIpv4Literal("10.1.2.3")).toBe(true);
    expect(isPrivateIpv4Literal("192.168.0.1")).toBe(true);
    expect(isPrivateIpv4Literal("172.16.0.1")).toBe(true);
    expect(isPrivateIpv4Literal("172.31.255.255")).toBe(true);
    expect(isPrivateIpv4Literal("172.32.0.1")).toBe(false);
    expect(isPrivateIpv4Literal("169.254.1.1")).toBe(true);
    expect(isPrivateIpv4Literal("8.8.8.8")).toBe(false);
    expect(isPrivateIpv4Literal("example.com")).toBe(false);
  });

  it("classifies IPv6 loopback and unique-local", () => {
    expect(isNonPublicAddress("::1")).toBe(true);
    expect(isNonPublicAddress("[fd00::1]")).toBe(true);
    expect(isNonPublicAddress("fe80::1")).toBe(true);
    expect(isNonPublicAddress("2606:4700:4700::1111")).toBe(false);
  });
});

describe("buildBloodArgs", () => {
  it("builds allowlisted invocations only", () => {
    const url = "https://example.com/a";
    expect(buildBloodArgs("markdown", url)).toEqual(["markdown", url]);
    expect(buildBloodArgs("text", url)).toEqual(["text", url]);
    expect(buildBloodArgs("links", url)).toEqual(["links", url]);
    expect(buildBloodArgs("html", url)).toEqual(["html", url]);
    expect(buildBloodArgs("metadata", url)).toEqual(["metadata", url]);
  });

  it("renders screenshots small, as JPEG, to the caller's file", () => {
    const args = buildBloodArgs("screenshot", "https://example.com", {
      screenshotPath: "C:\\Temp\\shot.jpg",
    });
    expect(args[0]).toBe("screenshot");
    expect(args).toContain("--format");
    expect(args).toContain("jpeg");
    expect(args).toContain("-o");
    expect(args).toContain("C:\\Temp\\shot.jpg");
    // No server/eval/script surface exists in the allowlist.
    expect(JSON.stringify(args)).not.toMatch(/serve|eval|mcp|script/i);
  });

  it("refuses a screenshot without an output path", () => {
    expect(() => buildBloodArgs("screenshot", "https://example.com")).toThrow(/output path/);
  });
});

describe("scrubbedBloodEnv", () => {
  it("inherits an allowlist only and strips secrets and injectors", () => {
    const env = scrubbedBloodEnv({
      PATH: "C:\\Windows",
      HOME: "/home/user",
      NODE_OPTIONS: "--inspect=9229",
      NEXUS_GOOGLE_CLIENT_ID: "secret-client",
      BLOOD_BROWSER_TOKEN: "secret-token",
      AWS_SECRET_ACCESS_KEY: "secret-key",
    });
    expect(env.PATH).toBe("C:\\Windows");
    expect(env.HOME).toBe("/home/user");
    expect(env.NODE_OPTIONS).toBeUndefined();
    expect(env.NEXUS_GOOGLE_CLIENT_ID).toBeUndefined();
    expect(env.BLOOD_BROWSER_TOKEN).toBeUndefined();
    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
  });

  it("pins Blood's own safety switches on", () => {
    const env = scrubbedBloodEnv({ BLOOD_JS_JIT: "1", BLOOD_BROWSER_NO_UPDATE_NOTIFIER: "0" });
    expect(env.BLOOD_JS_JIT).toBe("0");
    expect(env.BLOOD_BROWSER_NO_UPDATE_NOTIFIER).toBe("1");
  });
});
