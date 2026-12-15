import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Feature inventory audit.
 *
 * Enumerates every IPC channel in the contract and reports whether the renderer
 * actually has a path to reach it. The contract is the single source of truth
 * for "what exists"; the renderer is the source of truth for "what a user can
 * do". The gap between them is the honest measure of completion - counting
 * handlers overstates it, and counting UI overstates it differently again.
 *
 * Run: node scripts/audit-features.mjs [--write]
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

const API = path.join(ROOT, "packages/shared/src/types/nexus-api.ts");
const RENDERER_DIR = path.join(ROOT, "packages/renderer/src");

function read(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...read(full, exts));
    else if (exts.some((e) => entry.name.endsWith(e))) {
      out.push(fs.readFileSync(full, "utf8"));
    }
  }
  return out;
}

/**
 * Normalise source so a call wrapped across lines still matches.
 * `nexus.tabs\n  .create(` becomes `nexus.tabs.create(`.
 */
function normalise(src) {
  return src.replace(/\s+/g, " ").replace(/\s+\./g, ".");
}

const apiSource = fs.readFileSync(API, "utf8");

const channels = [...apiSource.matchAll(/"([a-zA-Z]+:[a-zA-Z]+)"\s*:\s*\{/g)].map(
  (m) => m[1],
);

// Deduplicate: some names appear in both the invoke map and the event map.
const unique = [...new Set(channels)];

const renderer = normalise(read(RENDERER_DIR, [".ts", ".tsx"]).join("\n"));

/**
 * Channel -> the method name the preload actually exposes.
 *
 * The channel name is only a hint. `bookmarks:export` is exposed as
 * `exportHtml()` and `profiles:switch` as `switchTo()`, because `export` and
 * `switch` are awkward identifiers. Guessing the method from the channel
 * reported both as orphans - false positives that would make this report
 * actively misleading, so the real mapping is read from the preload instead.
 */
const PRELOAD = path.join(ROOT, "packages/preload/src/api.ts");
const methodFor = new Map();
if (fs.existsSync(PRELOAD)) {
  const preload = normalise(fs.readFileSync(PRELOAD, "utf8"));
  // Matches `someMethod: (i) => invoke("ns:channel", i)`.
  //
  // The `[^){;]*` matters: without it the pattern happily spans from a
  // namespace key through `{ method:` and reports the namespace as the method
  // name, which marks almost every channel as an orphan. Excluding `{` and
  // `;` keeps each match inside a single object literal.
  const re = /([A-Za-z_$][\w$]*)\s*:\s*\(?[^){;]*\)?\s*=>\s*invoke\(\s*"([^"]+?)"/g;
  for (const m of preload.matchAll(re)) methodFor.set(m[2], m[1]);
}

const reachable = [];
const orphaned = [];

for (const name of unique) {
  const [ns, channel] = name.split(":");
  // Prefer the preload's real method name; fall back to the channel's own.
  const method = methodFor.get(name) ?? channel;

  // Two legitimate shapes:
  //   nexus.tabs.create(...)     - an invoke
  //   nexus.events.on("tabs:onUpdated") - an event subscription
  const invoke = new RegExp(`nexus\\.${ns}\\.${method}\\b`);
  const event = new RegExp(`"${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`);

  (invoke.test(renderer) || event.test(renderer) ? reachable : orphaned).push(name);
}

/* ------------------------------ severity ------------------------------ */

/**
 * How bad is an orphan?
 *
 * SECURITY  - a security control with no way to reach it. The user cannot
 *             grant or review what the browser enforces.
 * UX        - the feature exists; the button does not.
 * DEAD      - superseded by a newer channel and safe to remove.
 */
const SEVERITY = {
  "permission:onRequest": "SECURITY",
  "vault:forOrigin": "UX",
  "page:onContextMenu": "UX",
  "page:onFindResult": "UX",
  "security:clearSites": "UX",
  "workspaces:delete": "UX",
  "workspaces:reorder": "UX",
  "tabs:renameGroup": "UX",
  "tabs:ungroup": "UX",
  "downloads:cancel": "UX",
  "shell:openExternal": "UX",
  "shell:openPath": "UX",
  "search:providers": "UX",
  "os:info": "UX",
  "tabs:extractArticle": "UX",
  "vault:import": "UX",
  "vault:update": "UX",
  "ai:chats": "UX",
  "bookmarks:update": "UX",
  "addons:uninstall": "UX",
  "pinned:reorder": "UX",
  "devtools:close": "UX",
  "tabs:clearRecentlyClosed": "UX",
  "tabs:getSplitView": "UX",
  "vpn:configure": "UX",
  "windows:onFocus": "UX",
  // Superseded: the vault replaced the plaintext password API entirely.
  //
  // These channels are REMOVED from the contract, not merely unwired, so they
  // no longer appear here. The same is true of the three events nothing ever
  // emitted. What remains in this list is a channel that exists and cannot be
  // reached - a real gap, not a stale note.
};

function severityOf(name) {
  return SEVERITY[name] ?? "UX";
}

/* ------------------------------- report ------------------------------- */

const bySeverity = { SECURITY: [], UX: [], DEAD: [] };
for (const name of orphaned) bySeverity[severityOf(name)].push(name);

const pct = ((reachable.length / unique.length) * 100).toFixed(1);

const lines = [];
lines.push("# Nexus feature inventory");
lines.push("");
lines.push(`Generated by \`scripts/audit-features.mjs\`. Do not edit by hand.`);
lines.push("");
lines.push(`- IPC channels declared: **${unique.length}**`);
lines.push(`- Reachable from the UI: **${reachable.length}** (${pct}%)`);
lines.push(`- Orphaned (no UI path): **${orphaned.length}**`);
lines.push("");
lines.push("A channel counts as reachable when the renderer either calls");
lines.push("`nexus.<ns>.<method>()` or subscribes to the event by name.");
lines.push("");

lines.push("## Security gaps");
lines.push("");
if (bySeverity.SECURITY.length === 0) lines.push("None.");
for (const n of bySeverity.SECURITY) {
  lines.push(`- \`${n}\` - declared and implemented, but nothing can reach it.`);
}
lines.push("");

lines.push("## Implemented but unreachable");
lines.push("");
lines.push("The capability exists in the main process. No user can invoke it.");
lines.push("");
lines.push("| Channel |");
lines.push("| --- |");
for (const n of bySeverity.UX) lines.push(`| \`${n}\` |`);
lines.push("");

lines.push("## Superseded");
lines.push("");
lines.push("Replaced by a newer channel; candidates for removal from the contract.");
lines.push("");
for (const n of bySeverity.DEAD) lines.push(`- \`${n}\``);
lines.push("");

lines.push("## Reachable surface by namespace");
lines.push("");
lines.push("| Namespace | Channels |");
lines.push("| --- | --- |");
const grouped = {};
for (const n of reachable) {
  const ns = n.split(":")[0];
  (grouped[ns] ??= []).push(n);
}
for (const ns of Object.keys(grouped).sort()) {
  lines.push(`| \`${ns}\` | ${grouped[ns].length} |`);
}
lines.push("");

const report = lines.join("\n");

if (process.argv.includes("--write")) {
  const out = path.join(ROOT, "docs/FEATURE-INVENTORY.md");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, report, "utf8");
  console.log(`[audit] wrote ${path.relative(ROOT, out)}`);
} else {
  process.stdout.write(report);
}

console.error(
  `[audit] ${reachable.length}/${unique.length} reachable` +
    (bySeverity.SECURITY.length ? `, ${bySeverity.SECURITY.length} SECURITY gap(s)` : ""),
);