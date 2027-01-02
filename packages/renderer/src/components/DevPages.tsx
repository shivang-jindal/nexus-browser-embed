import { useEffect, useMemo, useState } from "react";
import { nexus } from "../lib/api";
import { IconSearch } from "./icons";

/**
 * `nexus://version` and `nexus://gpu`.
 *
 * Chromium's `chrome://version` and `chrome://gpu` read the browser
 * process's internals, which do not exist in a browser built on Electron.
 * These read Electron's public API instead, so they report the truth about
 * THIS browser.
 */

/* ------------------------------- version ------------------------------- */

export function VersionPage() {
  const [info, setInfo] = useState<{
    app: string;
    electron: string;
    chrome: string;
    node: string;
    v8: string;
    platform: string;
    arch: string;
    release: string;
    locale: string;
    userAgent: string;
  } | null>(null);

  useEffect(() => {
    let alive = true;
    void nexus.system
      .version()
      .then((v) => {
        if (alive) setInfo(v);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="mx-auto w-full max-w-3xl px-8 py-8">
      <h1 className="nx-gradient-text-3 mb-1 text-[30px] font-black tracking-tight">
        Version
      </h1>
      <p className="mb-6 text-[13px] text-fg-muted">
        What is running. Every number is read from the live process.
      </p>

      {!info ? (
        <p className="text-[13px] text-fg-muted">Reading…</p>
      ) : (
        <dl className="overflow-hidden rounded-lg border border-border">
          <Row label="Nexus" value={info.app} />
          <Row label="Electron" value={info.electron} />
          <Row label="Chromium" value={info.chrome} />
          <Row label="Node.js" value={info.node} />
          <Row label="V8" value={info.v8} />
          <Row label="Platform" value={info.platform} />
          <Row label="Architecture" value={info.arch} />
          <Row label="Locale" value={info.locale} />
          <Row label="User agent" value={info.userAgent} />
        </dl>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline gap-4 border-b border-border/50 px-4 py-2.5 last:border-b-0">
      <dt className="w-36 shrink-0 text-[12px] text-fg-muted">{label}</dt>
      <dd className="min-w-0 break-all font-mono text-[12.5px]">{value}</dd>
    </div>
  );
}

/* --------------------------------- gpu --------------------------------- */

export function GpuPage() {
  const [info, setInfo] = useState<{
    features: Record<string, string>;
    vendor: string | null;
    renderer: string | null;
    device: string | null;
    driverVersion: string | null;
    hardwareAcceleration: boolean;
  } | null>(null);

  useEffect(() => {
    let alive = true;
    void nexus.system
      .gpu()
      .then((g) => {
        if (alive) setInfo(g);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const features = useMemo(
    () =>
      info
        ? Object.entries(info.features).sort(([a], [b]) => a.localeCompare(b))
        : [],
    [info],
  );

  return (
    <div className="mx-auto w-full max-w-3xl px-8 py-8">
      <h1 className="nx-gradient-text-3 mb-1 text-[30px] font-black tracking-tight">
        GPU
      </h1>
      <p className="mb-6 text-[13px] text-fg-muted">
        What the graphics hardware is doing, and which features it has.
      </p>

      {!info ? (
        <p className="text-[13px] text-fg-muted">Reading…</p>
      ) : (
        <>
          <div className="mb-6 flex flex-wrap gap-2">
            <Badge
              ok={info.hardwareAcceleration}
              label={
                info.hardwareAcceleration
                  ? "Hardware acceleration on"
                  : "Software rendering"
              }
            />
            {info.vendor && <Badge ok label={info.vendor} />}
            {info.renderer && <Badge ok label={info.renderer} />}
          </div>

          <dl className="overflow-hidden rounded-lg border border-border">
            {info.device && <Row label="Device" value={info.device} />}
            {info.driverVersion && (
              <Row label="Driver" value={info.driverVersion} />
            )}
            {features.map(([name, status]) => (
              <div
                key={name}
                className="flex items-baseline gap-4 border-b border-border/50 px-4 py-2 last:border-b-0"
              >
                <dt className="w-56 shrink-0 font-mono text-[12px] text-fg-muted">
                  {name}
                </dt>
                <dd className="min-w-0 break-all font-mono text-[12.5px]">
                  {status}
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </div>
  );
}

function Badge({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className="rounded-md px-2.5 py-1 text-[11.5px] font-semibold"
      style={{
        background: ok ? "rgb(var(--nx-accent) / 0.14)" : "rgb(var(--nx-warning) / 0.14)",
        border: `1px solid ${
          ok ? "rgb(var(--nx-accent) / 0.4)" : "rgb(var(--nx-warning) / 0.4)"
        }`,
        color: ok ? "rgb(var(--nx-accent))" : "rgb(var(--nx-warning))",
      }}
    >
      {label}
    </span>
  );
}

/* --------------------------------- net --------------------------------- */

type NetRow = {
  id: number;
  url: string;
  method: string;
  status: number | null;
  resourceType: string;
  durationMs: number | null;
  error: string | null;
  blocked: boolean;
  at: number;
};

/**
 * `nexus://net` - the request log.
 *
 * Chromium's `net-internals` reads the browser process's network stack
 * through an internal channel. This reads the same thing from the other
 * side: the request policy already sees every request the browser makes, so
 * it records them.
 */
export function NetPage() {
  const [rows, setRows] = useState<NetRow[]>([]);
  const [filter, setFilter] = useState("");

  const refresh = (): void => {
    void nexus.net
      .log()
      .then((r) => setRows(r))
      .catch(() => {});
  };

  useEffect(() => {
    refresh();
    // The log changes as pages load, so it is polled rather than pushed:
    // this page is the only thing that wants it, and a push channel would
    // mean an event per request for every open tab.
    const t = window.setInterval(refresh, 1500);
    return () => window.clearInterval(t);
  }, []);

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.url.toLowerCase().includes(q) ||
        r.resourceType.toLowerCase().includes(q) ||
        String(r.status ?? "").includes(q),
    );
  }, [rows, filter]);

  const blocked = rows.filter((r) => r.blocked).length;

  return (
    <div className="mx-auto w-full max-w-5xl px-8 py-8">
      <h1 className="nx-gradient-text-3 mb-1 text-[30px] font-black tracking-tight">
        Network log
      </h1>
      <p className="mb-5 text-[13px] text-fg-muted">
        Every request this browser made, newest first. {rows.length} recorded
        {blocked > 0 ? `, ${blocked} blocked before they left the machine` : ""}.
      </p>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <label className="nx-field flex h-9 min-w-[220px] flex-1 items-center gap-2 px-3">
          <IconSearch className="h-4 w-4 shrink-0 text-fg-muted" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter by URL, type or status"
            aria-label="Filter the request log"
            className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none"
          />
        </label>
        <button onClick={refresh} className="nx-btn h-9 px-3 text-[12px]">
          Refresh
        </button>
        <button
          onClick={() => {
            void nexus.net.clearLog().then(refresh);
          }}
          className="nx-btn h-9 px-3 text-[12px]"
        >
          Clear
        </button>
      </div>

      {shown.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-fg-muted">
          Nothing recorded yet. Load a page and come back.
        </p>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border">
          {shown.map((r) => (
            <div
              key={r.id}
              className="flex items-baseline gap-3 border-b border-border/50 px-3 py-2 last:border-b-0"
            >
              <span
                className="w-16 shrink-0 text-right font-mono text-[11.5px]"
                style={{
                  color: r.blocked
                    ? "rgb(var(--nx-danger))"
                    : r.status && r.status >= 400
                      ? "rgb(var(--nx-warning))"
                      : r.status
                        ? "rgb(var(--nx-accent))"
                        : "rgb(var(--nx-fg-muted))",
                }}
              >
                {r.blocked ? "BLOCK" : (r.status ?? "ERR")}
              </span>
              <span className="w-20 shrink-0 font-mono text-[11px] text-fg-muted">
                {r.resourceType}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">
                {r.url}
              </span>
              <span className="shrink-0 font-mono text-[11px] text-fg-muted">
                {r.durationMs === null ? "" : `${r.durationMs}ms`}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* --------------------------------- css audit --------------------------------- */

type CssAuditResult = Awaited<ReturnType<typeof nexus.devtools.cssAudit>>;
type TabChoice = { id: string; title: string; url: string };

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * `nexus://css` — measure a page's CSS without opening DevTools.
 *
 * The audit runs against a chosen WEBSITE tab (this page lives in its own
 * tab, so "the active tab" would be Nexus itself). Counts come from the
 * main process's analyzer over the stylesheets the page itself can read;
 * cross-origin sheets are reported as inaccessible, never estimated.
 */
/** Website tabs (never internal pages) for the dev pages' tab pickers. */
function useWebTabs() {
  const [tabs, setTabs] = useState<TabChoice[]>([]);
  const [tabId, setTabId] = useState("");
  useEffect(() => {
    let alive = true;
    void nexus.tabs
      .list({ workspaceId: "" })
      .then((all) => {
        if (!alive) return;
        const web = (all ?? []).filter(
          (t) => t.url && !t.url.startsWith("nexus://"),
        ) as TabChoice[];
        setTabs(web);
        if (web[0]) setTabId(web[0].id);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return { tabs, tabId, setTabId };
}

export function CssAuditPage() {
  const { tabs, tabId, setTabId } = useWebTabs();
  const [result, setResult] = useState<CssAuditResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (): Promise<void> => {
    if (!tabId) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      setResult(await nexus.devtools.cssAudit({ tabId }));
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const downloadSheet = async (sheetIndex: number): Promise<void> => {
    if (!tabId) return;
    setError(null);
    setNote(null);
    try {
      const r = await nexus.devtools.exportCssSheet({ tabId, sheetIndex });
      setNote(r.saved ? `Saved to ${r.path}` : "Save cancelled.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const copySummary = async (): Promise<void> => {
    if (!result) return;
    const text = [
      `CSS audit — ${result.title || result.url} (${result.url})`,
      `Stylesheets: ${result.sheetCount} readable, ${result.inaccessibleSheets} unreadable · Total CSS: ${formatBytes(result.totalBytes)}`,
      `Rules: ${result.ruleCount} · Declarations: ${result.declarationCount} · !important: ${result.importantCount} · Repeated properties: ${result.duplicateDeclarations} · Empty rules: ${result.emptyRules} · Unused selectors: ${result.unusedClassSelectors} class / ${result.unusedIdSelectors} id`,
      "Findings:",
      ...result.findings.map((f) => `- ${f}`),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setNote("Audit summary copied to the clipboard.");
    } catch {
      setError("Could not copy the summary — clipboard unavailable here.");
    }
  };

  const exportKind = async (kind: "html" | "css"): Promise<void> => {
    if (!tabId) return;
    setError(null);
    setNote(null);
    try {
      const r = await nexus.devtools.exportPage({ tabId, kind });
      setNote(r.saved ? `Saved to ${r.path}` : "Save cancelled.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="mx-auto w-full max-w-4xl px-8 py-8">
      <h1 className="nx-gradient-text-3 mb-1 text-[30px] font-black tracking-tight">
        CSS audit
      </h1>
      <p className="mb-6 text-[13px] text-fg-muted">
        What a page’s CSS actually contains: rules, declarations, !important
        fights, repeated properties, and per-stylesheet sizes. Readable
        stylesheets only — cross-origin ones are counted, not guessed.
      </p>

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <select
          value={tabId}
          onChange={(e) => setTabId(e.target.value)}
          aria-label="Website tab to audit"
          className="nx-field h-9 min-w-[260px] flex-1 px-3 text-[12.5px]"
        >
          {tabs.length === 0 && <option value="">No website tabs open</option>}
          {tabs.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title || t.url}
            </option>
          ))}
        </select>
        <button
          onClick={() => void run()}
          disabled={!tabId || busy}
          className="nx-btn h-9 px-3 text-[12px] disabled:opacity-40"
        >
          {busy ? "Auditing…" : "Run audit"}
        </button>
        <button
          onClick={() => void exportKind("html")}
          disabled={!tabId}
          className="nx-btn nx-btn-ghost h-9 px-3 text-[12px] disabled:opacity-40"
        >
          Download page HTML
        </button>
        <button
          onClick={() => void exportKind("css")}
          disabled={!tabId}
          className="nx-btn nx-btn-ghost h-9 px-3 text-[12px] disabled:opacity-40"
        >
          Download all CSS
        </button>
        <button
          onClick={() => void copySummary()}
          disabled={!result}
          className="nx-btn nx-btn-ghost h-9 px-3 text-[12px] disabled:opacity-40"
        >
          Copy summary
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-5 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-[12px]"
        >
          {error}
        </div>
      )}
      {note && <p className="mb-5 text-[12px] text-fg-muted">{note}</p>}

      {!result && !error && (
        <p className="text-[13px] text-fg-muted">
          Pick a website tab and run the audit. Open a site first if the list
          is empty.
        </p>
      )}

      {result && (
        <>
          <dl className="mb-6 overflow-hidden rounded-lg border border-border">
            <Row label="Page" value={`${result.title || result.url}`} />
            <Row label="Stylesheets read" value={String(result.sheetCount)} />
            {result.inaccessibleSheets > 0 && (
              <Row label="Unreadable (cross-origin)" value={String(result.inaccessibleSheets)} />
            )}
            <Row label="Total CSS" value={formatBytes(result.totalBytes)} />
            <Row label="Rules" value={String(result.ruleCount)} />
            <Row label="Declarations" value={String(result.declarationCount)} />
            <Row label="!important" value={String(result.importantCount)} />
            <Row label="Repeated properties" value={String(result.duplicateDeclarations)} />
            <Row label="Empty rules" value={String(result.emptyRules)} />
            <Row label="@media blocks" value={String(result.mediaQueries)} />
            <Row label="@keyframes" value={String(result.keyframes)} />
            <Row label="Inline style attributes" value={String(result.inlineStyleCount)} />
            <Row label="Elements / classes / ids" value={`${result.elementCount} / ${result.classCount} / ${result.idCount}`} />
            <Row label="Unused class selectors" value={String(result.unusedClassSelectors)} />
            <Row label="Unused id selectors" value={String(result.unusedIdSelectors)} />
          </dl>

          <h2 className="mb-2 text-[15px] font-bold">Findings</h2>
          <ul className="mb-6 list-disc space-y-1 pl-5 text-[12.5px] text-fg-muted">
            {result.findings.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>

          {result.sheets.length > 0 && (
            <>
              <h2 className="mb-2 text-[15px] font-bold">Stylesheets</h2>
              <div className="overflow-hidden rounded-lg border border-border">
                {result.sheets.map((s, i) => (
                  <div
                    key={`${s.href ?? "inline"}-${i}`}
                    className="flex items-baseline gap-3 border-b border-border/50 px-3 py-2 last:border-b-0"
                  >
                    <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]" title={s.href ?? "inline stylesheet"}>
                      {s.href ?? "inline stylesheet"}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-fg-muted">
                      {formatBytes(s.bytes)} · {s.ruleCount} rules · {s.declarationCount} decl
                      {s.importantCount > 0 ? ` · ${s.importantCount} !important` : ""}
                      {s.duplicateDeclarations > 0 ? ` · ${s.duplicateDeclarations} repeated` : ""}
                    </span>
                    <button
                      onClick={() => void downloadSheet(i)}
                      className="nx-btn nx-btn-ghost h-6 shrink-0 px-2 text-[11px]"
                      title="Download this stylesheet as a .css file"
                    >
                      CSS
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

/* -------------------------------- page source -------------------------------- */

type PageSourceResult = Awaited<ReturnType<typeof nexus.devtools.pageSource>>;

/**
 * `nexus://source` — the rendered HTML of a chosen website tab, searchable.
 *
 * This is the DOM as the browser built it (scripts run, elements added),
 * not the bytes the server sent. Capped at 2 MB crossing IPC; the header
 * says when the page was larger than that.
 */
export function SourcePage() {
  const { tabs, tabId, setTabId } = useWebTabs();
  const [result, setResult] = useState<PageSourceResult | null>(null);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async (): Promise<void> => {
    if (!tabId) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      setResult(await nexus.devtools.pageSource({ tabId }));
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const lines = useMemo(() => {
    if (!result) return [];
    const all = result.source.split("\n");
    const q = filter.trim().toLowerCase();
    const matched = q ? all.map((text, i) => ({ n: i + 1, text })).filter((l) => l.text.toLowerCase().includes(q)) : all.map((text, i) => ({ n: i + 1, text }));
    return matched.slice(0, 5000);
  }, [result, filter]);

  const totalLines = result ? result.source.split("\n").length : 0;

  return (
    <div className="mx-auto w-full max-w-5xl px-8 py-8">
      <h1 className="nx-gradient-text-3 mb-1 text-[30px] font-black tracking-tight">
        Page source
      </h1>
      <p className="mb-6 text-[13px] text-fg-muted">
        The rendered HTML of a website tab — what the browser built after
        scripts ran, not what the server sent. Capped at 2 MB.
      </p>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <select
          value={tabId}
          onChange={(e) => setTabId(e.target.value)}
          aria-label="Website tab whose source to view"
          className="nx-field h-9 min-w-[260px] flex-1 px-3 text-[12.5px]"
        >
          {tabs.length === 0 && <option value="">No website tabs open</option>}
          {tabs.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title || t.url}
            </option>
          ))}
        </select>
        <button
          onClick={() => void load()}
          disabled={!tabId || busy}
          className="nx-btn h-9 px-3 text-[12px] disabled:opacity-40"
        >
          {busy ? "Reading…" : "Load source"}
        </button>
        <label className="nx-field flex h-9 min-w-[200px] flex-1 items-center gap-2 px-3">
          <IconSearch className="h-4 w-4 shrink-0 text-fg-muted" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter lines"
            aria-label="Filter source lines"
            className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none"
          />
        </label>
        <button
          onClick={async () => {
            if (!result) return;
            try {
              await navigator.clipboard.writeText(result.source);
              setNote("Full source copied to the clipboard.");
            } catch {
              setError("Could not copy — clipboard unavailable here.");
            }
          }}
          disabled={!result}
          className="nx-btn nx-btn-ghost h-9 px-3 text-[12px] disabled:opacity-40"
        >
          Copy source
        </button>
      </div>

      {error && (
        <div role="alert" className="mb-5 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-[12px]">
          {error}
        </div>
      )}
      {note && <p className="mb-5 text-[12px] text-fg-muted">{note}</p>}

      {!result && !error && (
        <p className="text-[13px] text-fg-muted">
          Pick a website tab and load its source. Open a site first if the list
          is empty.
        </p>
      )}

      {result && (
        <>
          <p className="mb-3 truncate font-mono text-[11.5px] text-fg-muted" title={result.url}>
            {result.title} — {result.url} · {formatBytes(result.totalBytes)} · {totalLines} lines
            {result.truncated ? " · truncated at 2 MB" : ""}
            {filter.trim() ? ` · ${lines.length} matching` : ""}
          </p>
          <div className="nx-scrollbar-y max-h-[65vh] overflow-auto rounded-lg border border-border bg-black/20 py-2 font-mono text-[11.5px] leading-relaxed">
            {lines.map((l) => (
              <div key={l.n} className="flex px-3 hover:bg-white/5">
                <span className="w-14 shrink-0 select-none pr-3 text-right text-fg-muted">{l.n}</span>
                <span className="min-w-0 whitespace-pre">{l.text || " "}</span>
              </div>
            ))}
            {lines.length === 0 && (
              <p className="px-4 py-3 text-fg-muted">No lines match “{filter}”.</p>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/* ---------------------------------- perf ---------------------------------- */

type PerfResult = Awaited<ReturnType<typeof nexus.devtools.perf>>;

function ms(v: number | null): string {
  return v === null ? "—" : `${v} ms`;
}

/**
 * `nexus://perf` — navigation timing and resource extremes for a chosen
 * website tab, from the page's own Performance API.
 */
export function PerfPage() {
  const { tabs, tabId, setTabId } = useWebTabs();
  const [result, setResult] = useState<PerfResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async (): Promise<void> => {
    if (!tabId) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await nexus.devtools.perf({ tabId }));
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const table = (title: string, rows: PerfResult["slowest"]) =>
    rows.length > 0 && (
      <>
        <h2 className="mb-2 mt-6 text-[15px] font-bold">{title}</h2>
        <div className="overflow-hidden rounded-lg border border-border">
          {rows.map((r, i) => (
            <div
              key={`${r.name}-${i}`}
              className="flex items-baseline gap-3 border-b border-border/50 px-3 py-2 last:border-b-0"
            >
              <span className="w-36 shrink-0 truncate font-mono text-[11px] text-fg-muted" title={r.name}>
                {r.type}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]" title={r.name}>
                {r.name}
              </span>
              <span className="shrink-0 font-mono text-[11px] text-fg-muted">
                {r.duration} ms · {formatBytes(r.transferSize)}
              </span>
            </div>
          ))}
        </div>
      </>
    );

  return (
    <div className="mx-auto w-full max-w-4xl px-8 py-8">
      <h1 className="nx-gradient-text-3 mb-1 text-[30px] font-black tracking-tight">
        Performance
      </h1>
      <p className="mb-6 text-[13px] text-fg-muted">
        How long a page took, and what took longest: navigation timing plus
        the slowest and largest resources it loaded.
      </p>

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <select
          value={tabId}
          onChange={(e) => setTabId(e.target.value)}
          aria-label="Website tab to measure"
          className="nx-field h-9 min-w-[260px] flex-1 px-3 text-[12.5px]"
        >
          {tabs.length === 0 && <option value="">No website tabs open</option>}
          {tabs.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title || t.url}
            </option>
          ))}
        </select>
        <button
          onClick={() => void load()}
          disabled={!tabId || busy}
          className="nx-btn h-9 px-3 text-[12px] disabled:opacity-40"
        >
          {busy ? "Measuring…" : "Measure"}
        </button>
      </div>

      {error && (
        <div role="alert" className="mb-5 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-[12px]">
          {error}
        </div>
      )}

      {!result && !error && (
        <p className="text-[13px] text-fg-muted">
          Pick a website tab and measure it. Open a site first if the list is
          empty.
        </p>
      )}

      {result && (
        <>
          <dl className="overflow-hidden rounded-lg border border-border">
            <Row label="Page" value={result.title || result.url} />
            <Row label="First byte (response start)" value={ms(result.responseStart)} />
            <Row label="DOM content loaded" value={ms(result.domContentLoaded)} />
            <Row label="Load event" value={ms(result.loadEvent)} />
            <Row label="Navigation duration" value={ms(result.duration)} />
            <Row label="Resources measured" value={String(result.resourceCount)} />
            <Row label="Total transferred" value={formatBytes(result.totalTransferBytes)} />
          </dl>
          {table("Slowest resources", result.slowest)}
          {table("Largest resources", result.largest)}
        </>
      )}
    </div>
  );
}

/* --------------------------------- storage --------------------------------- */

type StorageResult = Awaited<ReturnType<typeof nexus.devtools.storage>>;

/**
 * `nexus://storage` — local/session storage sizes and cookie names for a
 * chosen website tab. Values are never collected: sizes and names only.
 * IndexedDB is not enumerated here (async APIs vary); DevTools covers it.
 */
export function StoragePage() {
  const { tabs, tabId, setTabId } = useWebTabs();
  const [result, setResult] = useState<StorageResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async (): Promise<void> => {
    if (!tabId) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await nexus.devtools.storage({ tabId }));
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const entryTable = (title: string, store: StorageResult["local"]) => (
    <>
      <h2 className="mb-2 mt-6 text-[15px] font-bold">{title}</h2>
      {store.entryCount === 0 ? (
        <p className="text-[12.5px] text-fg-muted">Nothing stored.</p>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border">
          {store.largest.map((e) => (
            <div
              key={e.key}
              className="flex items-baseline gap-3 border-b border-border/50 px-3 py-2 last:border-b-0"
            >
              <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]" title={e.key}>
                {e.key}
              </span>
              <span className="shrink-0 font-mono text-[11px] text-fg-muted">{formatBytes(e.bytes)}</span>
            </div>
          ))}
        </div>
      )}
    </>
  );

  return (
    <div className="mx-auto w-full max-w-4xl px-8 py-8">
      <h1 className="nx-gradient-text-3 mb-1 text-[30px] font-black tracking-tight">
        Storage
      </h1>
      <p className="mb-6 text-[13px] text-fg-muted">
        What a page has stored on this machine: localStorage and
        sessionStorage sizes by key, plus cookie names and sizes. Values are
        never read out — sizes only. IndexedDB is not enumerated here;
        DevTools covers it.
      </p>

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <select
          value={tabId}
          onChange={(e) => setTabId(e.target.value)}
          aria-label="Website tab to inspect"
          className="nx-field h-9 min-w-[260px] flex-1 px-3 text-[12.5px]"
        >
          {tabs.length === 0 && <option value="">No website tabs open</option>}
          {tabs.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title || t.url}
            </option>
          ))}
        </select>
        <button
          onClick={() => void load()}
          disabled={!tabId || busy}
          className="nx-btn h-9 px-3 text-[12px] disabled:opacity-40"
        >
          {busy ? "Reading…" : "Inspect storage"}
        </button>
      </div>

      {error && (
        <div role="alert" className="mb-5 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-[12px]">
          {error}
        </div>
      )}

      {!result && !error && (
        <p className="text-[13px] text-fg-muted">
          Pick a website tab and inspect it. Open a site first if the list is
          empty.
        </p>
      )}

      {result && (
        <>
          <dl className="overflow-hidden rounded-lg border border-border">
            <Row label="Page" value={result.title || result.url} />
            <Row label="localStorage" value={`${result.local.entryCount} entries · ${formatBytes(result.local.totalBytes)}`} />
            <Row label="sessionStorage" value={`${result.session.entryCount} entries · ${formatBytes(result.session.totalBytes)}`} />
            <Row label="Cookies (names only)" value={`${result.cookieCount} cookies · ${formatBytes(result.cookieBytes)} of values`} />
          </dl>
          {entryTable("Largest localStorage keys", result.local)}
          {entryTable("Largest sessionStorage keys", result.session)}
          {result.cookies.length > 0 && (
            <>
              <h2 className="mb-2 mt-6 text-[15px] font-bold">Largest cookies (names only)</h2>
              <div className="overflow-hidden rounded-lg border border-border">
                {result.cookies.map((c) => (
                  <div
                    key={c.name}
                    className="flex items-baseline gap-3 border-b border-border/50 px-3 py-2 last:border-b-0"
                  >
                    <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]" title={c.name}>
                      {c.name}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-fg-muted">{formatBytes(c.bytes)}</span>
                  </div>
                ))}
              </div>
            </>
          )}
          <p className="mt-4 text-[12px] text-fg-muted">
            Clearing a site’s storage lives in Settings → Data &amp; Privacy.
          </p>
        </>
      )}
    </div>
  );
}
