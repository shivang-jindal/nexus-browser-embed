import { describe, it, expect, vi } from "vitest";
import {
  globalContentRule,
  applySpellcheckSetting,
} from "../../packages/main/src/services/content-policy";

describe("globalContentRule", () => {
  it("allows everything while the switch is off", () => {
    for (const resourceType of ["script", "subFrame", "image", "mainFrame"]) {
      expect(globalContentRule({ blockScripts: false, resourceType })).toBe(
        "allow",
      );
    }
  });

  it("blocks scripts and frames when the switch is on", () => {
    for (const resourceType of ["script", "subFrame"]) {
      expect(globalContentRule({ blockScripts: true, resourceType })).toBe(
        "block",
      );
    }
  });

  it("leaves other content types alone", () => {
    for (const resourceType of [
      "mainFrame",
      "image",
      "stylesheet",
      "font",
      "xhr",
    ]) {
      expect(globalContentRule({ blockScripts: true, resourceType })).toBe(
        "allow",
      );
    }
  });
});

describe("applySpellcheckSetting", () => {
  it("forwards the setting to the session", () => {
    const setSpellCheckerEnabled = vi.fn();
    expect(
      applySpellcheckSetting({ setSpellCheckerEnabled }, false),
    ).toBe(true);
    expect(setSpellCheckerEnabled).toHaveBeenCalledWith(false);
  });

  it("reports failure instead of throwing when the API is missing", () => {
    expect(applySpellcheckSetting({}, true)).toBe(false);
  });
});
