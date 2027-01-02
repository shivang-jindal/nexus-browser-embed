/**
 * CSS audit for the open page — the `nexus://css` developer page.
 *
 * Two halves, deliberately separated:
 *
 * 1. A PURE analyzer (`analyzeCssText` / `summarizeCssAudit`) that turns CSS
 *    text into counts and findings. No DOM, no Electron: fully unit-testable,
 *    and the same code path the live audit uses.
 * 2. A collector that reads the page's stylesheets from inside the tab via
 *    an isolated world (the page's own scripts never run, and the result
 *    comes back as JSON text). Cross-origin sheets that the page itself
 *    cannot read are counted as inaccessible rather than guessed at.
 *
 * The analyzer is an approximation by design: it understands comments,
 * strings, nested at-rules and CSS nesting well enough to count rules,
 * declarations, `!important`, repeated properties and empty rules, but it is
 * not a full CSS parser and does not claim to be one. Findings are phrased
 * as observations ("N declarations use !important"), not verdicts.
 */

export type CssTextStats = {
  bytes: number;
  lines: number;
  ruleCount: number;
  declarationCount: number;
  importantCount: number;
  /** Properties declared more than once inside the same block. */
  duplicateDeclarations: number;
  emptyRules: number;
  mediaQueries: number;
  keyframes: number;
  idSelectors: number;
  classSelectors: number;
  /** Every class/id name appearing in selectors (with escapes resolved). */
  classNames: string[];
  idNames: string[];
};

export type CssSheetInput = { href: string | null; cssText: string };

export type CollectedCssAudit = {
  url: string;
  title: string;
  sheets: CssSheetInput[];
  inaccessibleSheets: number;
  inlineStyleCount: number;
  elementCount: number;
  classCount: number;
  idCount: number;
  /** Class/id names actually present in the DOM. Absent = not collected (unknown), distinct from empty. */
  usedClasses?: string[];
  usedIds?: string[];
};

export type CssSheetSummary = {
  href: string | null;
  bytes: number;
  ruleCount: number;
  declarationCount: number;
  importantCount: number;
  duplicateDeclarations: number;
};

export type CssAuditSummary = {
  url: string;
  title: string;
  sheetCount: number;
  inaccessibleSheets: number;
  totalBytes: number;
  ruleCount: number;
  declarationCount: number;
  importantCount: number;
  duplicateDeclarations: number;
  emptyRules: number;
  mediaQueries: number;
  keyframes: number;
  inlineStyleCount: number;
  elementCount: number;
  classCount: number;
  idCount: number;
  unusedClassSelectors: number;
  unusedIdSelectors: number;
  sheets: CssSheetSummary[];
  findings: string[];
};

/* ------------------------------ text utilities ------------------------------ */

/** Remove CSS comments, respecting string literals. Each becomes a space. */
function stripComments(css: string): string {
  let out = "";
  let quote: string | null = null;
  for (let i = 0; i < css.length; i++) {
    const ch = css[i]!;
    if (quote) {
      out += ch;
      if (ch === "\\" && i + 1 < css.length) out += css[++i];
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      out += " ";
      i = end === -1 ? css.length : end + 1;
      continue;
    }
    out += ch;
  }
  return out;
}

/**
 * Split a declaration block body on top-level semicolons (paren- and
 * string-aware), returning the segments that look like declarations.
 */
function splitDeclarations(body: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quote: string | null = null;
  let parens = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (quote) {
      current += ch;
      if (ch === "\\" && i + 1 < body.length) current += body[++i];
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "(") parens++;
    else if (ch === ")") parens = Math.max(0, parens - 1);
    if (ch === ";" && parens === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

/**
 * Split a block body into its own declaration text and its nested blocks
 * (CSS nesting), e.g. `color:red; &:hover{color:blue}` → declText
 * "color:red;" and one nested block with prelude "&:hover".
 */
function splitNested(body: string): { declText: string; nested: { prelude: string; inner: string }[] } {
  const nested: { prelude: string; inner: string }[] = [];
  let declText = "";
  let segment = "";
  let quote: string | null = null;
  let i = 0;
  while (i < body.length) {
    const ch = body[i]!;
    if (quote) {
      segment += ch;
      if (ch === "\\" && i + 1 < body.length) segment += body[++i];
      else if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      segment += ch;
      i++;
      continue;
    }
    if (ch === "{") {
      // The segment since the last ';' or '}' is this nested block's prelude;
      // anything before the last ';' in it belongs to the declaration text.
      const lastSemi = segment.lastIndexOf(";");
      let prelude: string;
      if (lastSemi === -1) {
        prelude = segment.trim();
      } else {
        declText += segment.slice(0, lastSemi + 1);
        prelude = segment.slice(lastSemi + 1).trim();
      }
      // Find the matching close.
      let depth = 1;
      let j = i + 1;
      let innerQuote: string | null = null;
      while (j < body.length && depth > 0) {
        const c = body[j]!;
        if (innerQuote) {
          if (c === "\\") j++;
          else if (c === innerQuote) innerQuote = null;
        } else if (c === '"' || c === "'") innerQuote = c;
        else if (c === "{") depth++;
        else if (c === "}") depth--;
        j++;
      }
      nested.push({ prelude, inner: body.slice(i + 1, depth === 0 ? j - 1 : body.length) });
      segment = "";
      i = j;
      continue;
    }
    if (ch === "}") {
      // Unbalanced at this level; treat as a boundary.
      declText += segment;
      segment = "";
      i++;
      continue;
    }
    segment += ch;
    i++;
  }
  declText += segment;
  return { declText, nested };
}

/* --------------------------------- analyzer --------------------------------- */

export function analyzeCssText(css: string): CssTextStats {
  const stats: CssTextStats = {
    bytes: Buffer.byteLength(css, "utf8"),
    lines: css.split("\n").length,
    ruleCount: 0,
    declarationCount: 0,
    importantCount: 0,
    duplicateDeclarations: 0,
    emptyRules: 0,
    mediaQueries: 0,
    keyframes: 0,
    idSelectors: 0,
    classSelectors: 0,
    classNames: [],
    idNames: [],
  };
  if (!css.trim()) return stats;

  const text = stripComments(css);

  /** Count declarations in a flat block body; returns how many were found. */
  function countDeclarations(body: string): number {
    let found = 0;
    const seen = new Set<string>();
    for (const segment of splitDeclarations(body)) {
      const colon = segment.indexOf(":");
      if (colon === -1) continue;
      const prop = segment.slice(0, colon).trim().toLowerCase();
      if (!prop || /[\s{}]/.test(prop)) continue;
      const value = segment.slice(colon + 1);
      found++;
      stats.declarationCount++;
      if (/!important\s*$/i.test(value.trim())) stats.importantCount++;
      if (seen.has(prop)) stats.duplicateDeclarations++;
      seen.add(prop);
    }
    return found;
  }

  function countSelector(prelude: string): void {
    const ids = prelude.match(/#[\w-]+/g) ?? [];
    const classes = prelude.match(/\.[\w-]+/g) ?? [];
    stats.idSelectors += ids.length;
    stats.classSelectors += classes.length;
    for (const raw of ids) stats.idNames.push(raw.slice(1).replace(/\\(.)/g, "$1"));
    for (const raw of classes) stats.classNames.push(raw.slice(1).replace(/\\(.)/g, "$1"));
  }

  /** Count a style rule's declarations plus any nested rules, recursively. */
  function countRuleBody(body: string): { declarations: number; nestedRules: number } {
    const { declText, nested } = splitNested(body);
    let declarations = countDeclarations(declText);
    let nestedRules = 0;
    for (const block of nested) {
      nestedRules++;
      stats.ruleCount++;
      countSelector(block.prelude);
      const sub = countRuleBody(block.inner);
      declarations += sub.declarations;
      nestedRules += sub.nestedRules;
    }
    return { declarations, nestedRules };
  }

  /**
   * Walk one level of rules. `body` is CSS text at one nesting level;
   * style-rule blocks are declaration-counted here, at-rule blocks recurse.
   */
  const walk = (body: string): void => {
    let i = 0;
    let preludeStart = 0;
    let quote: string | null = null;
    while (i < body.length) {
      const ch = body[i]!;
      if (quote) {
        if (ch === "\\") i++;
        else if (ch === quote) quote = null;
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        i++;
        continue;
      }
      if (ch === ";") {
        // At-rule statement (@import, @charset …) or stray text: not a rule.
        preludeStart = i + 1;
        i++;
        continue;
      }
      if (ch === "}") {
        // Unbalanced close at this level; resync after it.
        preludeStart = i + 1;
        i++;
        continue;
      }
      if (ch !== "{") {
        i++;
        continue;
      }

      // Found a block: prelude is everything since the last boundary.
      const prelude = body.slice(preludeStart, i).trim();
      // Find the matching close brace (string-aware).
      let depth = 1;
      let j = i + 1;
      let innerQuote: string | null = null;
      while (j < body.length && depth > 0) {
        const c = body[j]!;
        if (innerQuote) {
          if (c === "\\") j++;
          else if (c === innerQuote) innerQuote = null;
        } else if (c === '"' || c === "'") innerQuote = c;
        else if (c === "{") depth++;
        else if (c === "}") depth--;
        j++;
      }
      const inner = body.slice(i + 1, depth === 0 ? j - 1 : body.length);
      const lower = prelude.toLowerCase();

      if (lower.startsWith("@media")) {
        stats.mediaQueries++;
        walk(inner);
      } else if (lower.startsWith("@keyframes") || lower.startsWith("@-webkit-keyframes")) {
        stats.keyframes++;
        // Frame selectors (from/to/50%) are not style rules; skip the inside.
      } else if (lower.startsWith("@")) {
        // @supports/@layer/@container/@font-face/@page and friends: recurse so
        // nested style rules still count; a flat declaration block (@font-face)
        // contributes declarations when the recursion finds no rules inside.
        const before = stats.declarationCount;
        walk(inner);
        if (stats.declarationCount === before) countDeclarations(inner);
      } else if (prelude) {
        stats.ruleCount++;
        countSelector(prelude);
        const { declarations } = countRuleBody(inner);
        if (declarations === 0 && !inner.includes("{")) stats.emptyRules++;
      }

      i = j;
      preludeStart = j;
    }
  };

  walk(text);
  return stats;
}

function formatKb(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(bytes >= 102_400 ? 0 : 1)} KB`;
}

/** Aggregate per-sheet analyses into the summary the UI renders, with findings. */
export function summarizeCssAudit(collected: CollectedCssAudit): CssAuditSummary {
  const perSheet = collected.sheets.map((s) => analyzeCssText(s.cssText));
  const totals = perSheet.reduce<CssTextStats>(
    (acc, s) => ({
      bytes: acc.bytes + s.bytes,
      lines: acc.lines + s.lines,
      ruleCount: acc.ruleCount + s.ruleCount,
      declarationCount: acc.declarationCount + s.declarationCount,
      importantCount: acc.importantCount + s.importantCount,
      duplicateDeclarations: acc.duplicateDeclarations + s.duplicateDeclarations,
      emptyRules: acc.emptyRules + s.emptyRules,
      mediaQueries: acc.mediaQueries + s.mediaQueries,
      keyframes: acc.keyframes + s.keyframes,
      idSelectors: acc.idSelectors + s.idSelectors,
      classSelectors: acc.classSelectors + s.classSelectors,
      classNames: [...acc.classNames, ...s.classNames],
      idNames: [...acc.idNames, ...s.idNames],
    }),
    {
      bytes: 0,
      lines: 0,
      ruleCount: 0,
      declarationCount: 0,
      importantCount: 0,
      duplicateDeclarations: 0,
      emptyRules: 0,
      mediaQueries: 0,
      keyframes: 0,
      idSelectors: 0,
      classSelectors: 0,
      classNames: [],
      idNames: [],
    },
  );

  // Dead selectors: named in CSS but absent from the current DOM. Only
  // meaningful when the collector actually enumerated the DOM - an absent
  // list means "unknown", reported as 0 without a finding. Classes can be
  // added by script after load, so the wording says "currently".
  let unusedClassSelectors = 0;
  let unusedIdSelectors = 0;
  if (Array.isArray(collected.usedClasses)) {
    const used = new Set(collected.usedClasses);
    unusedClassSelectors = new Set(totals.classNames.filter((n) => !used.has(n))).size;
  }
  if (Array.isArray(collected.usedIds)) {
    const used = new Set(collected.usedIds);
    unusedIdSelectors = new Set(totals.idNames.filter((n) => !used.has(n))).size;
  }

  const findings: string[] = [];
  if (totals.bytes > 300_000) {
    findings.push(
      `Large CSS payload: ${formatKb(totals.bytes)} across ${collected.sheets.length} readable stylesheet(s).`,
    );
  }
  if (totals.importantCount > 20) {
    findings.push(
      `${totals.importantCount} declarations use !important — specificity fights are likely hiding here.`,
    );
  }
  if (totals.duplicateDeclarations > 0) {
    findings.push(
      `${totals.duplicateDeclarations} declaration(s) repeat a property inside the same block; the earlier value never applies.`,
    );
  }
  if (totals.emptyRules > 0) {
    findings.push(`${totals.emptyRules} empty rule(s) declare nothing.`);
  }
  if (collected.inaccessibleSheets > 0) {
    findings.push(
      `${collected.inaccessibleSheets} stylesheet(s) could not be read (cross-origin) and are not counted above.`,
    );
  }
  if (collected.inlineStyleCount > 50) {
    findings.push(
      `${collected.inlineStyleCount} elements carry inline style attributes, which no stylesheet can override cleanly.`,
    );
  }
  if (totals.mediaQueries === 0 && collected.sheets.length > 1) {
    findings.push("No @media rules were found in the readable CSS.");
  }
  if (unusedClassSelectors > 0) {
    findings.push(
      `${unusedClassSelectors} class selector(s) match no element currently on the page (script may add them later).`,
    );
  }
  if (unusedIdSelectors > 0) {
    findings.push(`${unusedIdSelectors} id selector(s) match no element currently on the page.`);
  }
  if (findings.length === 0) {
    findings.push("No obvious CSS problems found in the readable stylesheets.");
  }

  return {
    url: collected.url,
    title: collected.title,
    sheetCount: collected.sheets.length,
    inaccessibleSheets: collected.inaccessibleSheets,
    totalBytes: totals.bytes,
    ruleCount: totals.ruleCount,
    declarationCount: totals.declarationCount,
    importantCount: totals.importantCount,
    duplicateDeclarations: totals.duplicateDeclarations,
    emptyRules: totals.emptyRules,
    mediaQueries: totals.mediaQueries,
    keyframes: totals.keyframes,
    inlineStyleCount: collected.inlineStyleCount,
    elementCount: collected.elementCount,
    classCount: collected.classCount,
    idCount: collected.idCount,
    unusedClassSelectors,
    unusedIdSelectors,
    sheets: collected.sheets.map((s, i) => ({
      href: s.href,
      bytes: perSheet[i]!.bytes,
      ruleCount: perSheet[i]!.ruleCount,
      declarationCount: perSheet[i]!.declarationCount,
      importantCount: perSheet[i]!.importantCount,
      duplicateDeclarations: perSheet[i]!.duplicateDeclarations,
    })),
    findings,
  };
}

/** Cap for page-source payloads crossing IPC. */
export const SOURCE_MAX_BYTES = 2 * 1024 * 1024;

/**
 * Prepare rendered HTML for the source viewer: cap by UTF-8 bytes (never
 * splitting a multi-byte character in half) and report what was cut.
 */
export function prepareSourceText(html: string): { text: string; truncated: boolean; totalBytes: number; lineCount: number } {
  const totalBytes = Buffer.byteLength(html, "utf8");
  if (totalBytes <= SOURCE_MAX_BYTES) {
    return { text: html, truncated: false, totalBytes, lineCount: html.split("\n").length };
  }
  let text = html;
  while (Buffer.byteLength(text, "utf8") > SOURCE_MAX_BYTES) {
    text = text.slice(0, Math.floor(text.length * 0.9));
  }
  return { text, truncated: true, totalBytes, lineCount: text.split("\n").length };
}

/** Every readable stylesheet joined for the "download all CSS" export. */
export function combinedCssText(collected: CollectedCssAudit): string {
  return collected.sheets
    .map((s) => `/* ${s.href ?? "inline stylesheet"} */\n${s.cssText}`)
    .join("\n\n");
}

/* --------------------------------- collector --------------------------------- */

/**
 * Runs INSIDE the page (isolated world). Must stay a single self-contained
 * expression returning a JSON string: Electron does not give the function
 * closure scope. Reads at most ~2 MB of CSS per sheet to bound the payload
 * crossing IPC.
 */
export const CSS_AUDIT_COLLECTOR = `(() => {
  const sheets = [];
  let inaccessible = 0;
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      let text = "";
      for (const rule of Array.from(sheet.cssRules || [])) {
        try { text += rule.cssText + "\\n"; } catch (e) { /* one bad rule */ }
        if (text.length > 2000000) break;
      }
      if (text) sheets.push({ href: sheet.href || null, cssText: text.slice(0, 2000000) });
    } catch (e) {
      inaccessible++;
    }
  }
  let inline = 0;
  const ids = new Set();
  const classes = new Set();
  const all = document.querySelectorAll("*");
  const limit = Math.min(all.length, 5000);
  for (let i = 0; i < limit; i++) {
    const el = all[i];
    if (el.hasAttribute && el.hasAttribute("style")) inline++;
    if (el.id) ids.add(el.id);
    if (typeof el.className === "string" && el.className) {
      for (const c of el.className.split(/\\s+/)) if (c) classes.add(c);
    }
  }
  return JSON.stringify({
    sheets,
    inaccessibleSheets: inaccessible,
    inlineStyleCount: inline,
    elementCount: all.length,
    classCount: classes.size,
    idCount: ids.size,
    usedClasses: Array.from(classes).slice(0, 3000),
    usedIds: Array.from(ids).slice(0, 3000),
  });
})()`;

/** World id for the audit collector; extensions use 9910/9911. */
export const CSS_AUDIT_WORLD_ID = 9912;

/**
 * Collect a page's CSS from its webContents. Returns null when the page is
 * gone, still loading without a document, or refused the script - callers
 * turn that into a plain "nothing to audit" message.
 */
export async function collectCssAudit(
  wc: Electron.WebContents,
): Promise<CollectedCssAudit | null> {
  try {
    const raw = (await wc.executeJavaScriptInIsolatedWorld(
      CSS_AUDIT_WORLD_ID,
      [{ code: CSS_AUDIT_COLLECTOR }],
      false,
    )) as string;
    const parsed = JSON.parse(raw) as {
      sheets: CssSheetInput[];
      inaccessibleSheets: number;
      inlineStyleCount: number;
      elementCount: number;
      classCount: number;
      idCount: number;
      usedClasses?: string[];
      usedIds?: string[];
    };
    return {
      url: wc.getURL(),
      title: wc.getTitle(),
      sheets: Array.isArray(parsed.sheets) ? parsed.sheets : [],
      inaccessibleSheets: parsed.inaccessibleSheets ?? 0,
      inlineStyleCount: parsed.inlineStyleCount ?? 0,
      elementCount: parsed.elementCount ?? 0,
      classCount: parsed.classCount ?? 0,
      idCount: parsed.idCount ?? 0,
      usedClasses: Array.isArray(parsed.usedClasses) ? parsed.usedClasses : undefined,
      usedIds: Array.isArray(parsed.usedIds) ? parsed.usedIds : undefined,
    };
  } catch {
    return null;
  }
}
