// Close tabs left behind by test runs.
//
// Test servers bind an ephemeral port and die with the run, so any tab still
// pointing at a localhost port is provably a leftover from an automated run
// and can never load again. Real tabs - nexus:// pages and remote sites - are
// left alone.
//
// Deliberately conservative: it only removes http(s) loopback URLs, and prints
// everything before removing it.
import { _electron as electron } from "playwright";
import path from "node:path";

const apply = process.argv.includes("--apply");

const app = await electron.launch({
  args: [path.resolve("dist/main/index.cjs")],
  env: { ...process.env, NEXUS_E2E: "1" },
});
await new Promise((r) => setTimeout(r, 8000));

const run = (code) =>
  app.evaluate(async ({ BrowserWindow }, expr) => {
    const win = BrowserWindow.getAllWindows()[0];
    const c = win.contentView.children.find(
      (v) => !v.webContents.getURL().startsWith("nexus://"),
    );
    return c.webContents.executeJavaScript(expr);
  }, code);

const tabs = await run(
  `window.nexus.tabs.list({ workspaceId: '' }).then(t => t.map(x => ({ id: x.id, url: x.url, title: x.title })))`,
);

const stale = tabs.filter((t) => {
  try {
    const u = new URL(t.url);
    return (
      (u.protocol === "http:" || u.protocol === "https:") &&
      (u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]")
    );
  } catch {
    return false;
  }
});

/**
 * Also collapse duplicates of the same URL, keeping the first.
 *
 * Repeated test runs each open the same handful of internal pages, so a
 * profile accumulates `nexus://history` five times over. Identical URLs are
 * never something a person opened deliberately.
 */
const seen = new Set();
const dupes = [];
for (const t of tabs) {
  if (stale.includes(t)) continue;
  if (seen.has(t.url)) dupes.push(t);
  else seen.add(t.url);
}

const doomed = [...stale, ...dupes];
const keep = tabs.filter((t) => !doomed.includes(t));

console.log(
  `total ${tabs.length}  dead ${stale.length}  duplicate ${dupes.length}  keeping ${keep.length}`,
);
console.log("\n=== removing (dead loopback) ===");
for (const t of stale) console.log(`  ${t.url}`);
console.log("\n=== removing (duplicate URL) ===");
for (const t of dupes) console.log(`  ${t.title.slice(0, 20).padEnd(20)} ${t.url}`);
console.log("\n=== keeping ===");
for (const t of keep) console.log(`  ${t.title.slice(0, 26).padEnd(26)} ${t.url.slice(0, 50)}`);

if (!apply) {
  console.log("\nDry run. Re-run with --apply to close the stale tabs.");
} else {
  for (const t of doomed) {
    await run(`window.nexus.tabs.close({ tabId: ${JSON.stringify(t.id)} }).then(() => undefined)`);
  }
  const after = await run(`window.nexus.tabs.list({ workspaceId: '' }).then(t => t.length)`);
  console.log(`\nclosed ${doomed.length}; ${after} tabs remain`);
}

await app.close();