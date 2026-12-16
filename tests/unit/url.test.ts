import { describe, it, expect } from "vitest";
import {
  normalizeNewTabUrl,
  newTabUrlOrDefault,
  homepageUrlOrDefault,
  DEFAULT_NEW_TAB_URL,
  DEFAULT_HOMEPAGE,
} from "../../packages/shared/src/utils/url";

describe("normalizeNewTabUrl", () => {
  it("accepts an internal page and keeps its path", () => {
    expect(normalizeNewTabUrl("nexus://history")).toBe("nexus://history");
    expect(normalizeNewTabUrl("nexus://doc/abc")).toBe("nexus://doc/abc");
    // Aliases resolve to a real page, so they are accepted as written.
    expect(normalizeNewTabUrl("nexus://proton")).toBe("nexus://proton");
  });

  it("refuses a nexus:// host that does not exist", () => {
    expect(normalizeNewTabUrl("nexus://not-a-page")).toBeNull();
    expect(normalizeNewTabUrl("nexus://")).toBeNull();
  });

  it("accepts http and https and normalises them", () => {
    expect(normalizeNewTabUrl("https://example.com")).toBe(
      "https://example.com/",
    );
    expect(normalizeNewTabUrl("http://example.com/a?b=1")).toBe(
      "http://example.com/a?b=1",
    );
  });

  it("refuses code and local-file schemes", () => {
    for (const bad of [
      "javascript:alert(1)",
      "file:///C:/Windows/System32",
      "data:text/html,<h1>hi</h1>",
      "about:blank",
      "chrome://settings",
    ]) {
      expect(normalizeNewTabUrl(bad)).toBeNull();
    }
  });

  it("refuses empty and unparseable values", () => {
    expect(normalizeNewTabUrl("   ")).toBeNull();
    expect(normalizeNewTabUrl("example")).toBeNull();
  });

  it("trims surrounding whitespace", () => {
    expect(normalizeNewTabUrl("  nexus://newtab  ")).toBe("nexus://newtab");
  });

  it("lower-cases the host but keeps the path", () => {
    expect(normalizeNewTabUrl("nexus://HISTORY")).toBe("nexus://history");
    expect(normalizeNewTabUrl("nexus://doc/AbC")).toBe("nexus://doc/AbC");
  });
});

describe("newTabUrlOrDefault", () => {
  it("falls back to the shipped page for anything invalid", () => {
    expect(newTabUrlOrDefault("javascript:alert(1)")).toBe(DEFAULT_NEW_TAB_URL);
    expect(newTabUrlOrDefault("")).toBe(DEFAULT_NEW_TAB_URL);
  });

  it("returns a valid choice unchanged", () => {
    expect(newTabUrlOrDefault("nexus://settings")).toBe("nexus://settings");
  });
});

describe("homepageUrlOrDefault", () => {
  it("accepts exactly what a new tab accepts", () => {
    expect(homepageUrlOrDefault("nexus://history")).toBe("nexus://history");
    expect(homepageUrlOrDefault("https://example.com")).toBe("https://example.com/");
  });

  it("refuses code and file schemes", () => {
    for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x"]) {
      expect(homepageUrlOrDefault(bad)).toBe(DEFAULT_HOMEPAGE);
    }
  });

  it("falls back to the shipped homepage for an unknown internal page", () => {
    expect(homepageUrlOrDefault("nexus://no-such-page")).toBe(DEFAULT_HOMEPAGE);
  });
});
