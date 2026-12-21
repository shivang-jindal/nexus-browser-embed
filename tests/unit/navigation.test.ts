import { describe, it, expect } from "vitest";
import {
  blockedNavigationReason,
  isDangerousUrl,
  schemeOf,
  shouldBlockNavigation,
} from "../../packages/main/src/browser/navigation";

/**
 * The navigation guard.
 *
 * This is the choke point that stops a page from turning a click into
 * `javascript:` execution or a `file:` read. It used to compare a colon-less
 * scheme against a list of schemes written with colons, so every check
 * missed and the guard silently allowed everything.
 */

describe("navigation guard", () => {
  it("reads the scheme the way browsers write it, without the colon", () => {
    expect(schemeOf("JavaScript:alert(1)")).toBe("javascript");
    expect(schemeOf("https://example.com")).toBe("https");
    expect(schemeOf("no-scheme-here")).toBe("");
  });

  it("refuses every scheme on the dangerous list", () => {
    for (const scheme of [
      "javascript",
      "vbscript",
      "file",
      "data",
      "blob",
      "about",
      "chrome",
      "devtools",
      "chrome-extension",
      "view-source",
      "ws",
      "wss",
    ]) {
      expect(isDangerousUrl(`${scheme}:payload`), scheme).toBe(true);
      expect(shouldBlockNavigation(`${scheme}:payload`), scheme).toBe(true);
    }
  });

  it("still allows ordinary web and internal navigation", () => {
    expect(isDangerousUrl("https://example.com/login")).toBe(false);
    expect(shouldBlockNavigation("https://example.com/login")).toBe(false);
    expect(shouldBlockNavigation("http://example.com")).toBe(false);
    expect(shouldBlockNavigation("nexus://newtab")).toBe(false);
    // An empty address is not something to navigate to.
    expect(shouldBlockNavigation("")).toBe(true);
  });

  it("explains a refusal, and never includes the page-supplied URL", () => {
    const reason = blockedNavigationReason("javascript:alert(document.cookie)");
    expect(reason).toMatch(/javascript:/);
    expect(reason).not.toContain("alert");

    expect(blockedNavigationReason("https://example.com")).toBeNull();
    expect(blockedNavigationReason("nexus://history")).toBeNull();
    expect(blockedNavigationReason("")).toMatch(/could not read/i);
  });
});
