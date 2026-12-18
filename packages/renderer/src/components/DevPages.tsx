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
