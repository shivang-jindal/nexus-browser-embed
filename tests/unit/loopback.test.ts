import { describe, it, expect } from "vitest";
import { isLoopbackHostname, isLoopbackUrl } from "../../packages/main/src/services/loopback";

/**
 * The HTTPS-upgrade exemption.
 *
 * Chrome's HTTPS-First Mode exempts loopback, and loopback is a range, not one
 * address. A dev server bound to 127.0.0.2 (or reached through the mapped IPv6
 * form) is just as local as one on 127.0.0.1, and force-upgrading it to https
 * breaks it for no security benefit.
 */

describe("isLoopbackHostname", () => {
  it("accepts every IPv4 loopback address, not only 127.0.0.1", () => {
    for (const host of ["127.0.0.1", "127.0.0.2", "127.1.2.3", "127.255.255.254"]) {
      expect(isLoopbackHostname(host), host).toBe(true);
    }
  });

  it("accepts IPv6 loopback in every form the URL parser produces", () => {
    for (const host of ["::1", "[::1]", "::ffff:127.0.0.1", "::ffff:7f00:1", "[::ffff:7f00:1]"]) {
      expect(isLoopbackHostname(host), host).toBe(true);
    }
  });

  it("accepts localhost and its subdomains", () => {
    for (const host of ["localhost", "LOCALHOST", "app.localhost"]) {
      expect(isLoopbackHostname(host), host).toBe(true);
    }
  });

  it("does not exempt ordinary private or public addresses", () => {
    for (const host of ["10.0.0.1", "192.168.1.1", "128.0.0.1", "8.8.8.8", "example.com", "::2", ""]) {
      expect(isLoopbackHostname(host), host).toBe(false);
    }
  });
});

describe("isLoopbackUrl", () => {
  it("reads the hostname out of a real URL", () => {
    expect(isLoopbackUrl("http://127.0.0.2:3000/")).toBe(true);
    expect(isLoopbackUrl("http://[::1]:5173/")).toBe(true);
    expect(isLoopbackUrl("https://example.com/")).toBe(false);
    expect(isLoopbackUrl("not a url")).toBe(false);
  });
});
