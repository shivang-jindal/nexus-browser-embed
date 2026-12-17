import { describe, it, expect } from "vitest";
import {
  isTrustedIpcSender,
  type SenderFacts,
} from "../../packages/main/src/services/ipc-trust";

/**
 * The IPC trust rule.
 *
 * The preload gate decides what a page is *given*; this decides what the main
 * process *accepts*. Both have to agree, and the main-process half is the one
 * that still holds if the preload is ever wrong - so the cases that must be
 * refused are written down here.
 */

const base: SenderFacts = {
  url: "nexus://newtab",
  isMainFrame: true,
  isChromeTarget: false,
};

describe("isTrustedIpcSender", () => {
  it("accepts our internal pages", () => {
    expect(isTrustedIpcSender(base)).toBe(true);
    expect(isTrustedIpcSender({ ...base, url: "nexus://settings" })).toBe(true);
  });

  it("accepts the chrome view whatever it was loaded from", () => {
    // file:// in a build, http://localhost:5173 in dev - the URL is not the
    // thing that makes the chrome trusted, its registered WebContents is.
    expect(
      isTrustedIpcSender({
        ...base,
        url: "file:///C:/app/dist/renderer/index.html",
        isChromeTarget: true,
      }),
    ).toBe(true);
    expect(
      isTrustedIpcSender({
        ...base,
        url: "http://localhost:5173/",
        isChromeTarget: true,
      }),
    ).toBe(true);
  });

  it("refuses a subframe even of a trusted page", () => {
    expect(isTrustedIpcSender({ ...base, isMainFrame: false })).toBe(false);
    expect(
      isTrustedIpcSender({ ...base, isMainFrame: false, isChromeTarget: true }),
    ).toBe(false);
  });

  it("refuses remote and local-file documents", () => {
    for (const url of [
      "https://example.com/",
      "http://example.com/",
      "file:///C:/Windows/System32/drivers/etc/hosts",
      "data:text/html,<script>alert(1)</script>",
      "about:blank",
      "",
    ]) {
      expect(isTrustedIpcSender({ ...base, url })).toBe(false);
    }
  });

  it("refuses an unparseable frame URL", () => {
    expect(isTrustedIpcSender({ ...base, url: "not a url" })).toBe(false);
  });
});
