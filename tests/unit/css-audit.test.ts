import { describe, it, expect } from "vitest";
import {
  analyzeCssText,
  combinedCssText,
  prepareSourceText,
  summarizeCssAudit,
  SOURCE_MAX_BYTES,
  type CollectedCssAudit,
} from "../../packages/main/src/services/css-audit";

/**
 * The CSS analyzer behind `nexus://css`. Pure-text in, counts out: these
 * cases pin the counting rules (comments/strings cannot fake braces,
 * nested rules count once, keyframe frames are not style rules) so the
 * audit page never reports numbers nobody can reproduce.
 */

describe("analyzeCssText", () => {
  it("returns zeros for empty input", () => {
    const s = analyzeCssText("  \n  ");
    expect(s.ruleCount).toBe(0);
    expect(s.declarationCount).toBe(0);
    expect(s.bytes).toBeGreaterThan(0);
  });

  it("counts rules, declarations, and !important", () => {
    const s = analyzeCssText("a{color:red;margin:0} .b{padding:1px !important}");
    expect(s.ruleCount).toBe(2);
    expect(s.declarationCount).toBe(3);
    expect(s.importantCount).toBe(1);
    expect(s.classSelectors).toBe(1);
  });

  it("counts repeated properties in the same block only", () => {
    const s = analyzeCssText("a{color:red;color:blue} b{color:green}");
    expect(s.duplicateDeclarations).toBe(1);
    expect(s.declarationCount).toBe(3);
  });

  it("counts empty rules", () => {
    const s = analyzeCssText("a{} b{color:red} c{ }");
    expect(s.emptyRules).toBe(2);
    expect(s.ruleCount).toBe(3);
  });

  it("ignores braces inside comments and strings", () => {
    const s = analyzeCssText("/* a{color:red} */ a{content:\"}\";color:blue}");
    expect(s.ruleCount).toBe(1);
    expect(s.declarationCount).toBe(2);
  });

  it("recurses into @media and counts its rules", () => {
    const s = analyzeCssText("@media (max-width:600px){a{color:red}b{margin:0}} c{padding:0}");
    expect(s.mediaQueries).toBe(1);
    expect(s.ruleCount).toBe(3);
    expect(s.declarationCount).toBe(3);
  });

  it("does not count @keyframes frames as style rules", () => {
    const s = analyzeCssText("@keyframes spin{from{transform:rotate(0)}to{transform:rotate(360deg)}} a{color:red}");
    expect(s.keyframes).toBe(1);
    expect(s.ruleCount).toBe(1);
    expect(s.declarationCount).toBe(1);
  });

  it("counts CSS nesting (nested selectors) as rules with their declarations", () => {
    const s = analyzeCssText(".card{color:red;&:hover{color:blue}}");
    expect(s.ruleCount).toBe(2);
    expect(s.declarationCount).toBe(2);
    expect(s.emptyRules).toBe(0);
  });

  it("counts @font-face declarations without inventing a rule", () => {
    const s = analyzeCssText("@font-face{font-family:X;src:url(x.woff2)} a{color:red}");
    expect(s.ruleCount).toBe(1);
    expect(s.declarationCount).toBe(3);
  });

  it("handles at-rule statements (@import) without breaking following rules", () => {
    const s = analyzeCssText('@import "theme.css"; a{color:red}');
    expect(s.ruleCount).toBe(1);
    expect(s.declarationCount).toBe(1);
  });
});

describe("prepareSourceText", () => {
  it("passes small documents through untouched with line counts", () => {
    const out = prepareSourceText("<html>\n<body>hi</body>\n</html>");
    expect(out.truncated).toBe(false);
    expect(out.lineCount).toBe(3);
    expect(out.text).toContain("<body>hi</body>");
  });

  it("caps oversized documents by bytes without splitting characters", () => {
    const big = "é".repeat(SOURCE_MAX_BYTES); // 2 bytes each in UTF-8
    const out = prepareSourceText(big);
    expect(out.truncated).toBe(true);
    expect(Buffer.byteLength(out.text, "utf8")).toBeLessThanOrEqual(SOURCE_MAX_BYTES);
    expect(out.totalBytes).toBe(SOURCE_MAX_BYTES * 2);
    expect(out.text.endsWith("é")).toBe(true);
  });
});

describe("summarizeCssAudit", () => {
  const base: CollectedCssAudit = {
    url: "https://example.com/",
    title: "Example",
    sheets: [],
    inaccessibleSheets: 0,
    inlineStyleCount: 0,
    elementCount: 10,
    classCount: 2,
    idCount: 1,
  };

  it("reports a clean page plainly", () => {
    const out = summarizeCssAudit({
      ...base,
      sheets: [{ href: null, cssText: "a{color:red}" }],
    });
    expect(out.ruleCount).toBe(1);
    expect(out.findings).toEqual(["No obvious CSS problems found in the readable stylesheets."]);
    expect(out.sheets[0]).toMatchObject({ href: null, ruleCount: 1 });
  });

  it("surfaces duplicates, empty rules, and unreadable sheets as findings", () => {
    const out = summarizeCssAudit({
      ...base,
      inaccessibleSheets: 2,
      sheets: [{ href: "https://cdn.example.com/a.css", cssText: "a{color:red;color:blue} b{}" }],
    });
    expect(out.duplicateDeclarations).toBe(1);
    expect(out.emptyRules).toBe(1);
    expect(out.inaccessibleSheets).toBe(2);
    expect(out.findings.join("\n")).toMatch(/repeat a property/);
    expect(out.findings.join("\n")).toMatch(/empty rule/);
    expect(out.findings.join("\n")).toMatch(/could not be read/);
  });

  it("flags a large CSS payload", () => {
    const big = ".x{color:red;margin:0;padding:0}\n".repeat(12_000);
    const out = summarizeCssAudit({ ...base, sheets: [{ href: null, cssText: big }] });
    expect(out.totalBytes).toBeGreaterThan(300_000);
    expect(out.findings.join("\n")).toMatch(/Large CSS payload/);
  });

  it("collects selector names for dead-selector detection", () => {
    const s = analyzeCssText("#hero .card.featured, a.cta{color:red}");
    expect(s.classNames).toEqual(["card", "featured", "cta"]);
    expect(s.idNames).toEqual(["hero"]);
  });

  it("flags selectors absent from the collected DOM, and stays silent when unknown", () => {
    const known = summarizeCssAudit({
      ...base,
      usedClasses: ["card"],
      usedIds: ["hero"],
      sheets: [{ href: null, cssText: "#hero .card{color:red} #gone .missing{color:blue}" }],
    });
    expect(known.unusedClassSelectors).toBe(1);
    expect(known.unusedIdSelectors).toBe(1);
    expect(known.findings.join("\n")).toMatch(/class selector\(s\) match no element/);

    const unknown = summarizeCssAudit({
      ...base,
      sheets: [{ href: null, cssText: ".missing{color:blue}" }],
    });
    expect(unknown.unusedClassSelectors).toBe(0);
    expect(unknown.findings.join("\n")).not.toMatch(/match no element/);
  });

  it("joins sheets for export with their source labels", () => {
    const joined = combinedCssText({
      ...base,
      sheets: [
        { href: "https://example.com/a.css", cssText: "a{color:red}" },
        { href: null, cssText: "b{margin:0}" },
      ],
    });
    expect(joined).toContain("/* https://example.com/a.css */");
    expect(joined).toContain("/* inline stylesheet */");
    expect(joined).toContain("b{margin:0}");
  });
});
