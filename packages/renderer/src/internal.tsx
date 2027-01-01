import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { nexus, internalPage, hostIcon, hostOf, INTERNAL_PAGE_TITLES } from "./lib/api";
import { DataPage } from "./components/DataPage";
import { DashboardPage } from "./components/DashboardPage";
import { DocumentListPage } from "./components/DocumentListPage";
import { TemplatesPage } from "./components/TemplatesPage";
import { DocsPage } from "./components/DocsPage";
import { PresentationPage } from "./components/PresentationPage";
import { FormsPage } from "./components/FormsPage";
import { SearchEnginePicker } from "./components/SearchEnginePicker";
import { ProfilesPage } from "./components/ProfilesPage";
import { QuickActions } from "./components/LauncherPanel";
import { IconClose, IconChevronDown, IconChevronUp, IconPlus, IconSearch } from "./components/icons";
import { WelcomePage } from "./components/WelcomePage";
import { VpnPage } from "./components/VpnPage";
import { UrlsPage } from "./components/UrlsPage";
import { BrandPage } from "./components/BrandPage";
import { AccentPicker } from "./components/AccentPicker";
import { TasksPage } from "./components/TasksPage";
import { VersionPage, GpuPage, NetPage } from "./components/DevPages";
import { initTheme, applyTheme } from "./lib/theme";
import { useSettingsSnapshot, patchSettings } from "./lib/settings";
import { count, downloadPercent, downloadStateLabel, downloadSummary } from "./lib/format";
import type {
  Bookmark,
  Download,
  HistoryEntry,
  Addon,
  Theme,
  Workspace,
  SearchResult,
} from "@nexus/shared/types/browser";
import { WALLPAPERS } from "@nexus/shared/types/browser";
import { normalizeNewTabUrl } from "@nexus/shared/utils/url";
import "./styles/theme.css";
import "./styles/components.css";

/* ----------------------------- shell ----------------------------- */

/**
 * Animated field every internal page sits on.
 *
 * Three blurred colour blobs drift on long alternating loops plus a masked
 * perspective grid. It is `position: fixed`, `pointer-events: none` and sits at
 * z-index 0, so it can never intercept a click or affect layout.
 */
function Backdrop() {
  const s = useSettingsSnapshot();

  // Null until the first read lands. Falling back to the shipped defaults
  // keeps the first frame painted rather than blank.
  const wallpaper = s?.wallpaper ?? "aurora";

  // Everything animated is gated on one class so reduced motion is a single
  // switch rather than a per-animation decision that can be half applied.
  const motion = s?.reduceMotion ? "nx-still" : "";

  /*
    Low power mode applies here too.

    The new-tab backdrop is the most animated surface in the app: three
    drifting aurora blobs, a scanning grid, falling rain. On a machine
    without a GPU those are repainted in software, continuously, for as long
    as the tab is open.
  */
  const power = s?.lowPowerMode ? "nx-low-power" : "";

  return (
    <div className={`nx-backdrop nx-wp-${wallpaper} ${motion} ${power}`} aria-hidden>
      <span className="nx-aurora nx-aurora-a" />
      <span className="nx-aurora nx-aurora-b" />
      <span className="nx-aurora nx-aurora-c" />
      <span className="nx-gridfield" />
      <span className="nx-wp-traces" />
      <span className="nx-wp-rain" />
      <span className="nx-wp-pulse" />
    </div>
  );
}

function Page({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="nx-above nx-scrollbar-y h-full">
      <Backdrop />
      <div className="nx-page-shell mx-auto w-full max-w-5xl px-8 py-8">
        <header className="nx-wire-ticks mb-5">
          <h1 className="nx-gradient-text-3 text-2xl font-bold tracking-tight">
            {title}
          </h1>
          {subtitle && <p className="mt-1 text-sm text-fg-muted">{subtitle}</p>}
        </header>
        {children}
      </div>
    </div>
  );
}

const Card = ({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) => (
  <section className={`nx-frame nx-wire-notch nx-wire-corners mb-3 p-4 ${className}`}>
    {children}
  </section>
);

const H2 = ({ children }: { children: React.ReactNode }) => (
  <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-[0.2em] text-accent">
    {children}
  </h2>
);

/*
 * The three states every list page has, as one set of components.
 *
 * They used to be ad-hoc paragraphs: "No history yet." was shown while the
 * first IPC read was still in flight, so a slow machine flashed an empty
 * state before the rows arrived, and a failed read looked exactly like an
 * empty one. Each list now distinguishes loading, empty and failed, and the
 * wording says what to do next.
 */
const EmptyState = ({
  title,
  body,
  action,
}: {
  title: string;
  body?: string;
  action?: React.ReactNode;
}) => (
  <div className="nx-empty rounded-lg border border-dashed border-border/60 py-12">
    <p className="nx-empty-title">{title}</p>
    {body && <p className="nx-empty-body">{body}</p>}
    {action && <div className="mt-2">{action}</div>}
  </div>
);

const LoadingRows = ({ label = "Loading…" }: { label?: string }) => (
  <p className="flex items-center gap-2.5 py-6 text-[12px] text-fg-muted" role="status">
    <span className="nx-spinner nx-spinner-sm" aria-hidden />
    {label}
  </p>
);

const ErrorNotice = ({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) => (
  <div
    role="alert"
    className="flex items-center justify-between gap-3 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-[12px]"
  >
    <span className="min-w-0 flex-1">{message}</span>
    {onRetry && (
      <button className="nx-btn nx-btn-ghost h-7 shrink-0 px-2 text-[11px]" onClick={onRetry}>
        Try again
      </button>
    )}
  </div>
);

/* --------------------------- Nexus Grid --------------------------- */

/**
 * Per-site strength for the tiles.
 *
 * The tiles used to carry a hard-coded list of eight greens, picked by a hash
 * of the site's address. That was fine when the whole product was green,
 * but it meant the new-tab page - the most visible surface in the app -
 * stayed stubbornly coloured under a monochrome theme.
 *
 * So the tiles now take their colour from the theme's accent, and the
 * per-site variation is a shift in STRENGTH rather than in hue. A
 * monochrome page stays monochrome, a green page stays green, and neither
 * needs a list of its own.
 */
function tileStrength(url: string): string {
  let h = 0;
  for (let i = 0; i < url.length; i++) h = (h * 31 + url.charCodeAt(i)) >>> 0;
  // Eight steps between 0.14 and 0.36.
  const step = h % 8;
  return (0.14 + step * 0.031).toFixed(3);
}

/**
 * The date and time under the NEXUS wordmark.
 *
 * Isolated in its own component on purpose. It used to live in the new-tab
 * page's state, which meant a timer firing every second re-rendered the
 * whole page - the tiles, the search box, the shortcuts - sixty times a
 * minute, for the sake of two digits.
 *
 * Now only this small subtree re-renders, and only when the displayed minute
 * actually changes.
 */
function Clock() {
  const [text, setText] = useState(() => formatClock(new Date()));

  useEffect(() => {
    // Check every ten seconds rather than every second, and only write when
    // the minute has actually rolled over.
    const t = window.setInterval(() => {
      const next = formatClock(new Date());
      setText((cur) => (cur === next ? cur : next));
    }, 10_000);
    return () => window.clearInterval(t);
  }, []);

  return (
    <p className="mt-2.5 text-[11px] tracking-wide text-fg-muted">
      {text.date}
      <span className="mx-2 text-border">|</span>
      <span className="font-semibold tabular-nums text-accent">{text.time}</span>
    </p>
  );
}

/** The date and time, formatted the same way on every call. */
function formatClock(now: Date): { date: string; time: string } {
  return {
    date: now.toLocaleDateString(undefined, {
      weekday: "long",
      day: "numeric",
      month: "long",
    }),
    time: now.toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
    }),
  };
}

function NexusGrid() {
  const [q, setQ] = useState("");
  const [recent, setRecent] = useState<HistoryEntry[]>([]);
  const [marks, setMarks] = useState<Bookmark[]>([]);
  const [suggestions, setSuggestions] = useState<SearchResult[]>([]);
  const [shield, setShield] = useState<{ blocked: number; enabled: boolean } | null>(null);
  const [settings, setSettings] = useState<{ ecoMode: boolean; ramCap: number } | null>(null);
  const [editing, setEditing] = useState<{ title: string; url: string } | null>(null);
  useEffect(() => {
    void nexus.history.search({ query: "", limit: 14 }).then(setRecent).catch(() => {});
    void nexus.bookmarks.list().then(setMarks).catch(() => {});
    void nexus.shield
      .stats()
      .then((s) => setShield({ blocked: s.blocked, enabled: s.enabled }))
      .catch(() => {});
    void nexus.settings
      .get()
      .then((s) => setSettings({ ecoMode: s.ecoMode, ramCap: s.ramCap }))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!q.trim()) {
      setSuggestions([]);
      return;
    }
    const t = setTimeout(() => {
      void nexus.search.query({ query: q, limit: 6 }).then(setSuggestions).catch(() => {});
    }, 120);
    return () => clearTimeout(t);
  }, [q]);

  const tiles = useMemo(() => {
    const seen = new Set<string>();
    const out: Array<{ title: string; url: string }> = [];
    for (const b of marks) {
      if (!b.url || seen.has(b.url)) continue;
      seen.add(b.url);
      out.push({ title: b.title, url: b.url });
    }
    for (const r of recent) {
      if (seen.has(r.url)) continue;
      seen.add(r.url);
      out.push({ title: r.title || r.url, url: r.url });
    }
    return out.slice(0, 11);
  }, [marks, recent]);

  /** The internal page has no tab id of its own - navigate resolves to the active tab. */
  const go = (input: string): void => {
    const target = input.trim();
    if (target) void nexus.tabs.navigate({ tabId: "", url: target });
    setQ("");
  };

  const saveTile = async (): Promise<void> => {
    if (!editing?.url.trim()) return;
    await nexus.bookmarks.create({
      parentId: null,
      title: editing.title.trim() || editing.url.trim(),
      url: editing.url.trim(),
    });
    setMarks(await nexus.bookmarks.list());
    setEditing(null);
  };

  const removeTile = async (url: string): Promise<void> => {
    const match = marks.find((b) => b.url === url);
    if (!match) return;
    await nexus.bookmarks.delete({ id: match.id });
    setMarks(await nexus.bookmarks.list());
  };

  const greeting = (() => {
    const h = new Date().getHours();
    if (h < 5) return "Late night";
    if (h < 12) return "Good morning";
    if (h < 18) return "Good afternoon";
    return "Good evening";
  })();

  return (
    <div className="nx-above nx-scrollbar-y flex h-full flex-col overflow-y-auto">
      <Backdrop />
      {/* Wire halo traces the content area and fades at the top and bottom, so
          it frames the page without ever crossing into the rails or sitting
          behind the text. */}
      <span className="nx-halo" aria-hidden />

      <div className="nx-newtab-shell relative mx-auto flex w-full max-w-6xl shrink-0 flex-col items-center px-8 py-9">
        {/* ---- masthead ---- */}
        <header className="nx-wire-ticks mb-7 flex flex-col items-center text-center">
          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.42em] text-fg-muted">
            {greeting}
          </p>
          {/*
            The mark.

            The same artwork as the app icon, the favicon and the launch
            splash, served from the bundle rather than re-drawn here - so
            there is one piece of artwork in the product, not four.
          */}
          <img
            src="./brand/nexus-mark.svg"
            alt=""
            width={72}
            height={72}
            className="mb-1 h-[72px] w-[72px] select-none"
            style={{
              filter:
                "drop-shadow(0 0 22px rgb(var(--nx-accent) / 0.42))",
            }}
          />
          <h1 className="nx-gradient-text-3 text-[44px] font-black leading-none tracking-[0.16em] drop-shadow-[0_0_24px_rgb(var(--nx-accent)/0.4)]">
            NEXUS
          </h1>
          <Clock />
        </header>

        {/* ---- search ---- */}
        <div className="relative mb-8 w-full max-w-xl">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              go(q);
            }}
          >
            <div className="nx-frame nx-wire-corners nx-wire-notch flex h-[54px] items-center gap-3 px-4">
              <IconSearch className="h-4 w-4 shrink-0 text-accent" />
              <input
                id="nt-input"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search the web or enter an address"
                spellCheck={false}
                aria-label="Search or enter address"
                className="flex-1 bg-transparent text-[14px] outline-none placeholder:text-fg-muted"
              />
            </div>
          </form>

          {suggestions.length > 0 && (
            <div className="nx-glass absolute left-0 right-0 top-[62px] z-50 overflow-hidden py-1">
              {suggestions.map((s, i) => (
                <button
                  key={`${s.url}-${i}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    go(s.url);
                  }}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-2"
                >
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded bg-surface-2 text-[11px] font-bold text-accent">
                    {hostIcon(s.url)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px]">{s.title}</span>
                    <span className="block truncate text-[11px] text-fg-muted">{s.url}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* ---- quick access ---- */}
        <section className="w-full">
          <div className="nx-wire-trace mb-3 flex items-baseline gap-3">
            <h2 className="text-[10px] font-semibold uppercase tracking-[0.28em] text-accent">
              Quick access
            </h2>
            <span className="h-px flex-1 bg-gradient-to-r from-accent/30 to-transparent" />
          </div>

          <div className="nx-tile-grid">
            {tiles.map((t) => (
              <div key={t.url} className="group/tile relative" style={{ "--nx-tile-strength": tileStrength(t.url) } as React.CSSProperties}>
                <button
                  onClick={() => go(t.url)}
                  title={t.url}
                  className="nx-tile"
                  style={{ height: 108 }}
                >
                  <span className="nx-tile-face">
                    <span className="nx-tile-plate" />
                    <span
                      className="grid h-9 w-9 place-items-center rounded-lg text-[15px] font-black"
                      style={{
                        color: "rgb(var(--nx-accent))",
                        textShadow: "0 0 16px rgb(var(--nx-accent) / 0.45)",
                      }}
                    >
                      {hostIcon(t.url)}
                    </span>
                    <span className="w-full truncate text-center text-[11px] font-medium text-fg/90">
                      {t.title}
                    </span>
                  </span>
                </button>

                {/* Reveal-on-hover delete, matching the GX tile affordance. */}
                <button
                  onClick={() => void removeTile(t.url)}
                  aria-label={`Remove ${t.title}`}
                  title="Remove from quick access"
                  className="absolute right-2 top-2 grid h-5 w-5 place-items-center rounded bg-black/60 text-danger opacity-0 transition-opacity group-hover/tile:opacity-100"
                >
                  <IconClose className="h-3 w-3" />
                </button>
              </div>
            ))}

            {/* add tile */}
            <div className="nx-tile nx-tile-empty group" style={{ height: 108 }}>
              <button
                onClick={() => setEditing({ title: "", url: "" })}
                aria-label="Add a quick access tile"
                className="nx-tile-face w-full"
              >
                <span className="grid h-9 w-9 place-items-center rounded-lg border border-dashed border-fg-muted text-fg-muted transition-colors group-hover:text-accent">
                  <IconPlus className="h-4 w-4" />
                </span>
                <span className="text-[11px] text-fg-muted">Add tile</span>
              </button>
            </div>
          </div>

          {editing && (
            <div className="nx-glass mt-5 p-4">
              <div className="flex flex-wrap gap-3">
                <input
                  autoFocus
                  value={editing.url}
                  onChange={(e) => setEditing({ ...editing, url: e.target.value })}
                  placeholder="https://"
                  aria-label="Tile URL"
                  className="nx-field h-10 min-w-[220px] flex-1 px-3 text-[13px]"
                />
                <input
                  value={editing.title}
                  onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                  placeholder="Label (optional)"
                  aria-label="Tile label"
                  className="nx-field h-10 min-w-[180px] flex-1 px-3 text-[13px]"
                />
                <button onClick={() => void saveTile()} className="nx-btn nx-btn-primary px-4 py-2 text-[13px]">
                  Add
                </button>
                <button
                  onClick={() => setEditing(null)}
                  className="nx-btn nx-btn-ghost px-4 py-2 text-[13px]"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </section>

{/* Internal pages used to be reachable only by typing nexus:// into
              the omnibox. This is the real entry point. */}
          <div className="mt-7 flex flex-col items-center gap-2">
            <p className="text-[10px] uppercase tracking-[0.3em] text-fg-muted">
              Go to
            </p>
            <QuickActions onNavigate={(url) => void nexus.tabs.navigate({ tabId: "", url })} />
          </div>

        {/* ---- status strip ---- */}
        <section className="mt-auto w-full pt-10">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Widget
              label="Nexus Shield"
              value={
                shield
                  ? `${shield.blocked.toLocaleString()} blocked`
                  : "Loading…"
              }
              tone={shield?.enabled ? "ok" : "warn"}
              detail={shield?.enabled ? "Protection active" : "Paused"}
            />
            <Widget
              label="Memory"
              value={settings ? `Cap ${settings.ramCap} tabs` : "Loading…"}
              tone={settings?.ecoMode ? "ok" : "idle"}
              detail={settings?.ecoMode ? "Eco Mode on" : "Standard renderers"}
            />
            <Widget
              label="Open"
              value={`${tiles.length} shortcuts`}
              tone="idle"
              detail={`${marks.length} bookmarks saved`}
            />
          </div>
        </section>
      </div>
    </div>
  );
}

const Widget = ({
  label,
  value,
  detail,
  tone,
}: {
  label: string;
  value: string;
  detail: string;
  tone: "ok" | "warn" | "idle";
}) => {
  const colour =
    tone === "ok"
      ? "rgb(var(--nx-accent))"
      : tone === "warn"
        ? "rgb(var(--nx-warning))"
        : "rgb(var(--nx-fg))";
  return (
    <div className="nx-frame nx-wire-notch nx-wire-corners p-3">
      <div className="mb-1.5 flex items-center gap-2">
        <span
          className="h-1.5 w-1.5 rounded-full"
          style={{
            background: colour,
            boxShadow: `0 0 8px ${colour}`,
          }}
        />
        <p className="text-[9.5px] font-semibold uppercase tracking-[0.2em] text-fg-muted">
          {label}
        </p>
      </div>
      <p className="truncate text-[14px] font-semibold" style={{ color: colour }}>
        {value}
      </p>
      <p className="mt-0.5 truncate text-[10.5px] text-fg-muted">{detail}</p>
    </div>
  );
};

/* --------------------------- Nexus Shield --------------------------- */

function Shield() {
  const [stats, setStats] = useState<{
    blocked: number;
    rules: number;
    listsLoaded: number;
    enabled: boolean;
  } | null>(null);

  const load = (): void => {
    void nexus.shield.stats().then(setStats).catch(() => {});
  };
  useEffect(load, []);

  return (
    <Page
      title="Nexus Shield"
      subtitle="Content blocking runs entirely on this machine from local filter lists."
    >
      <Card>
        <H2>Protection status</H2>
        <div className="grid grid-cols-3 gap-4">
          <Stat label="Requests blocked" value={stats?.blocked ?? 0} />
          <Stat label="Active rules" value={stats?.rules ?? 0} />
          <Stat label="Filter lists" value={stats?.listsLoaded ?? 0} />
        </div>
      </Card>

      <Card>
        <H2>Controls</H2>
        <div className="flex flex-wrap gap-3">
          <button
            className="nx-btn nx-btn-primary px-4 py-2 text-[13px]"
            onClick={async () => {
              setStats(await nexus.shield.setEnabled({ enabled: !stats?.enabled }));
            }}
          >
            {stats?.enabled ? "Turn Shield off" : "Turn Shield on"}
          </button>
          <button
            className="nx-btn nx-btn-ghost px-4 py-2 text-[13px]"
            onClick={async () => {
              setStats(await nexus.shield.reload());
              load();
            }}
          >
            Update filter lists
          </button>
        </div>
        <p className="mt-3 text-[12px] text-fg-muted">
          Status:{" "}
          <span className={stats?.enabled ? "text-accent" : "text-warning"}>
            {stats?.enabled ? "Active" : "Paused"}
          </span>
        </p>
      </Card>
    </Page>
  );
}

const Stat = ({ label, value }: { label: string; value: number | string }) => (
  <div className="nx-frame nx-wire-notch p-3">
    <p className="text-xl font-bold text-accent tabular-nums">
      {typeof value === "number" ? value.toLocaleString() : value}
    </p>
    <p className="mt-0.5 text-[10px] uppercase tracking-wide text-fg-muted">{label}</p>
  </div>
);

/* ------------------------------ history ------------------------------ */

function HistoryPage() {
  const [q, setQ] = useState("");
  // null means "still reading"; [] means "read, nothing there".
  const [rows, setRows] = useState<HistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback((query = ""): void => {
    setRows(null);
    setError(null);
    void nexus.history
      .search({ query, limit: 200 })
      .then(setRows)
      .catch((err: unknown) => {
        setRows([]);
        setError(err instanceof Error ? err.message : String(err));
      });
  }, []);
  useEffect(() => load(), [load]);

  const remove = async (id: string): Promise<void> => {
    try {
      await nexus.history.delete({ id });
      load(q);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const clearAll = async (): Promise<void> => {
    /*
     * Clearing history used to be one unguarded click on a ghost button.
     * It is irreversible, so it asks first - the same native confirmation
     * the rest of the product uses for destructive actions.
     */
    const ok = await nexus.dialogs.confirm({
      title: "Clear browsing history",
      message: "Every history entry on this profile will be deleted. This cannot be undone.",
    });
    if (!ok) return;
    try {
      await nexus.history.clear();
      setQ("");
      load("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const shown = rows?.length ?? 0;
  return (
    <Page
      title="History"
      subtitle={
        rows === null
          ? "Reading your browsing history…"
          : q
            ? `${count(shown, "match", "matches")} for “${q}”`
            : count(shown, "entry", "entries")
      }
    >
      <Card>
        <div className="nx-field flex h-10 items-center gap-2 px-3">
          <IconSearch className="h-4 w-4 shrink-0 text-fg-muted" />
          <input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              load(e.target.value);
            }}
            placeholder="Search history"
            aria-label="Search history"
            className="flex-1 bg-transparent text-[13px] outline-none"
          />
          {q && (
            <button
              className="nx-btn nx-btn-ghost h-6 w-6 shrink-0"
              aria-label="Clear search"
              onClick={() => {
                setQ("");
                load("");
              }}
            >
              <IconClose className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </Card>

      <Card>
        {error && <ErrorNotice message={error} onRetry={() => load(q)} />}
        {rows === null && <LoadingRows label="Reading history…" />}
        {rows !== null && rows.length === 0 && !error && (
          q ? (
            <EmptyState
              title={`No matches for “${q}”`}
              body="Every stored entry was searched. Try a shorter word, or clear the search to see everything."
              action={
                <button
                  className="nx-btn nx-btn-ghost h-8 px-3 text-[12px]"
                  onClick={() => {
                    setQ("");
                    load("");
                  }}
                >
                  Clear search
                </button>
              }
            />
          ) : (
            <EmptyState
              title="No browsing history yet"
              body="Pages you visit will appear here, newest first."
            />
          )
        )}
        {rows?.map((r) => (
          <div
            key={r.id}
            className="flex items-center gap-3 border-b border-border/40 py-2 last:border-0"
          >
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded bg-surface-2 text-[11px] font-bold text-accent">
              {hostIcon(r.url)}
            </span>
            <button
              className="min-w-0 flex-1 text-left"
              onClick={() => void nexus.tabs.navigate({ tabId: "", url: r.url })}
            >
              <span className="block truncate text-[13px]">{r.title || r.url}</span>
              <span className="block truncate text-[11px] text-fg-muted">{r.url}</span>
            </button>
            <span className="shrink-0 text-[11px] tabular-nums text-fg-muted">
              {new Date(r.visitedAt).toLocaleString()}
            </span>
            <button
              className="nx-btn nx-btn-ghost h-7 w-7 shrink-0"
              aria-label={`Delete history entry for ${r.title || r.url}`}
              title="Delete entry"
              onClick={() => void remove(r.id)}
            >
              <IconClose className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </Card>

      {rows !== null && rows.length > 0 && (
        <button
          className="nx-btn nx-btn-ghost px-4 py-2 text-[13px]"
          onClick={() => void clearAll()}
        >
          Clear all history
        </button>
      )}
    </Page>
  );
}

/* ----------------------------- bookmarks ----------------------------- */

function BookmarksPage() {
  const [items, setItems] = useState<Bookmark[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /**
   * Blood headless preview for one bookmark at a time.
   *
   * This is the task Blood exists for in Nexus: rendering a public page the
   * user has NOT opened, without spending a Chromium tab renderer on it. The
   * output arrives as text and is rendered as text - never as HTML - so a
   * hostile page cannot inject markup into the chrome through a preview.
   */
  const [preview, setPreview] = useState<{
    id: string;
    loading: boolean;
    text?: string;
    error?: string;
  } | null>(null);

  const togglePreview = async (item: Bookmark): Promise<void> => {
    if (!item.url) return;
    if (preview?.id === item.id && !preview.loading) {
      setPreview(null);
      return;
    }
    setPreview({ id: item.id, loading: true });
    try {
      const result = await nexus.blood.extract({ url: item.url, format: "markdown" });
      // The engine caps output at 8 MB; the panel shows the first slice. A
      // multi-megabyte <pre> would jank the chrome to display a preview.
      const shown =
        result.content.length > 200_000
          ? `${result.content.slice(0, 200_000)}\n\n…preview truncated for display…`
          : result.content;
      setPreview({
        id: item.id,
        loading: false,
        text: result.truncated ? `${shown}\n\n…output truncated by the engine cap…` : shown,
      });
    } catch (err) {
      setPreview({
        id: item.id,
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };
  const load = useCallback((): void => {
    void nexus.bookmarks
      .list()
      .then(setItems)
      .catch((err: unknown) => {
        setItems([]);
        setError(err instanceof Error ? err.message : String(err));
      });
  }, []);
  useEffect(load, [load]);

  const tree = useMemo(() => (items ? buildTree(items) : []), [items]);

  /**
   * Move a bookmark one slot up or down among its siblings.
   *
   * `orderIndex` is the only ordering column, so a move is a swap of two
   * values. Siblings are walked from the visible tree rather than from a
   * separate index so what the user sees is what gets reordered.
   */
  const move = async (node: Node, dir: -1 | 1): Promise<void> => {
    if (!items) return;
    const siblings = items
      .filter((b) => b.parentId === node.item.parentId)
      .sort((a, b) => a.orderIndex - b.orderIndex);
    const at = siblings.findIndex((b) => b.id === node.item.id);
    const other = siblings[at + dir];
    if (at < 0 || !other) return;

    await nexus.bookmarks.update({
      id: node.item.id,
      patch: { orderIndex: other.orderIndex },
    });
    await nexus.bookmarks.update({
      id: other.id,
      patch: { orderIndex: node.item.orderIndex },
    });
    load();
  };

  /** True when this node has a sibling in the given direction. */
  const canMove = (node: Node, dir: -1 | 1): boolean => {
    if (!items) return false;
    const siblings = items
      .filter((b) => b.parentId === node.item.parentId)
      .sort((a, b) => a.orderIndex - b.orderIndex);
    const at = siblings.findIndex((b) => b.id === node.item.id);
    return at >= 0 && at + dir >= 0 && at + dir < siblings.length;
  };

  return (
    <Page
      title="Bookmarks"
      subtitle={items === null ? "Reading your bookmarks…" : count(items.length, "bookmark")}
    >
      <Card>
        <H2>Add a bookmark</H2>
        <AddBookmarkForm onAdded={load} />
      </Card>

      <Card>
        {error && <ErrorNotice message={error} onRetry={load} />}
        {items === null && <LoadingRows label="Reading bookmarks…" />}
        {items !== null && tree.length === 0 && !error && (
          <EmptyState
            title="No bookmarks yet"
            body="Use the form above, or press Ctrl+D on any page to save it."
          />
        )}
        {tree.map((node) => (
          <React.Fragment key={node.item.id}>
          <div
            className="flex items-center gap-3 border-b border-border/40 py-2 last:border-0"
            style={{ paddingLeft: node.depth * 16 }}
          >
            <span className="text-[11px] text-accent">
              {node.item.folder ? "▸" : hostIcon(node.item.url ?? "")}
            </span>
            <button
              disabled={node.item.folder}
              className="min-w-0 flex-1 truncate text-left text-[13px] disabled:opacity-60"
              onClick={() =>
                node.item.url && void nexus.tabs.navigate({ tabId: "", url: node.item.url })
              }
            >
              {node.item.title}
            </button>
            {!node.item.folder && node.item.url && (
              <button
                className="nx-btn nx-btn-ghost h-7 shrink-0 px-2 text-[12px]"
                aria-label={`Preview ${node.item.title} without opening it`}
                title="Preview with the Blood headless engine - no tab is opened"
                disabled={preview?.id === node.item.id && preview.loading}
                onClick={() => void togglePreview(node.item)}
              >
                {preview?.id === node.item.id && !preview.loading
                  ? "Hide"
                  : preview?.id === node.item.id
                    ? "…"
                    : "Preview"}
              </button>
            )}
            <button
              className="nx-btn nx-btn-ghost h-7 w-6 disabled:opacity-40"
              aria-label={`Move ${node.item.title} up`}
              title="Move up"
              disabled={!canMove(node, -1)}
              onClick={() => void move(node, -1)}
            >
              <IconChevronUp className="h-3.5 w-3.5" />
            </button>
            <button
              className="nx-btn nx-btn-ghost h-7 w-6 disabled:opacity-40"
              aria-label={`Move ${node.item.title} down`}
              title="Move down"
              disabled={!canMove(node, 1)}
              onClick={() => void move(node, 1)}
            >
              <IconChevronDown className="h-3.5 w-3.5" />
            </button>
            <button
              className="nx-btn nx-btn-ghost h-7 w-7"
              aria-label={`Delete ${node.item.title}`}
              title="Delete bookmark"
              onClick={async () => {
                try {
                  await nexus.bookmarks.delete({ id: node.item.id });
                  load();
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err));
                }
              }}
            >
              <IconClose className="h-3.5 w-3.5" />
            </button>
          </div>
          {preview?.id === node.item.id && (
            <div
              className="border-b border-border/40 py-3"
              style={{ paddingLeft: node.depth * 16 + 28 }}
            >
              {preview.loading && (
                <p className="text-[12px] text-fg-muted" role="status">
                  Rendering headlessly with Blood…
                </p>
              )}
              {!preview.loading && preview.error && (
                <ErrorNotice message={preview.error} />
              )}
              {!preview.loading && preview.text !== undefined && (
                <pre className="nx-scrollbar-y max-h-80 overflow-y-auto whitespace-pre-wrap text-[12px] leading-relaxed text-fg-muted">
                  {preview.text || "That page produced no readable text."}
                </pre>
              )}
            </div>
          )}
          </React.Fragment>
        ))}
      </Card>

      <div className="flex gap-3">
        <button
          className="nx-btn nx-btn-ghost px-4 py-2 text-[13px]"
          disabled={!items?.length}
          onClick={async () => {
            try {
              const { html } = await nexus.bookmarks.exportHtml();
              const blob = new Blob([html], { type: "text/html" });
              const a = document.createElement("a");
              a.href = URL.createObjectURL(blob);
              a.download = "nexus-bookmarks.html";
              a.click();
              URL.revokeObjectURL(a.href);
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err));
            }
          }}
        >
          Export
        </button>
        <label className="nx-btn nx-btn-ghost cursor-pointer px-4 py-2 text-[13px]">
          Import
          <input
            type="file"
            accept=".html"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              // Reset first so choosing the same file twice fires a change again.
              e.target.value = "";
              if (!file) return;
              try {
                const html = await file.text();
                await nexus.bookmarks.importHtml({ html });
                load();
              } catch (err) {
                setError(err instanceof Error ? err.message : String(err));
              }
            }}
          />
        </label>
      </div>
    </Page>
  );
}

function AddBookmarkForm({ onAdded }: { onAdded: () => void }) {
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  return (
    <form
      className="flex flex-wrap gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!title || !url) return;
        await nexus.bookmarks.create({ parentId: null, title, url });
        setTitle("");
        setUrl("");
        onAdded();
      }}
    >
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Title"
        aria-label="Bookmark title"
        className="nx-field h-10 min-w-[160px] flex-1 px-3 text-[13px]"
      />
      <input
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="https://"
        aria-label="Bookmark URL"
        className="nx-field h-10 min-w-[200px] flex-1 px-3 text-[13px]"
      />
      <button type="submit" className="nx-btn nx-btn-primary px-4 py-2 text-[13px]">
        Add
      </button>
    </form>
  );
}

/* ----------------------------- downloads ----------------------------- */

function DownloadsPage() {
  // null means "still reading"; [] means "read, nothing there".
  const [rows, setRows] = useState<Download[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback((): void => {
    void nexus.downloads
      .list()
      .then(setRows)
      .catch((err: unknown) => {
        setRows([]);
        setError(err instanceof Error ? err.message : String(err));
      });
  }, []);

  useEffect(() => {
    load();
    /*
      Live progress.

      Main emits one event per DownloadItem state change, so the bar moves
      while the file arrives instead of freezing at whatever the list said
      when the page opened. The event carries the whole row, so a new download
      can be inserted and an existing one replaced without a second query.
    */
    const off = nexus.events.on("downloads:onUpdated", (d) => {
      setRows((prev) => {
        const base = prev ?? [];
        const at = base.findIndex((r) => r.id === d.id);
        if (at === -1) return [d, ...base];
        const next = [...base];
        next[at] = d;
        return next;
      });
    });
    return off;
  }, [load]);

  /**
   * Run one download action.
   *
   * Pause and resume can legitimately fail - the transfer may have finished
   * between the click and the call - so the failure is shown rather than
   * swallowed, and the list is re-read either way.
   */
  const act = async (action: () => Promise<unknown>): Promise<void> => {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    load();
  };

  const completed = rows?.filter((d) => d.state === "completed").length ?? 0;
  return (
    <Page
      title="Downloads"
      subtitle={
        rows === null ? "Reading your downloads…" : count(rows.length, "download")
      }
    >
      <Card>
        {error && <ErrorNotice message={error} onRetry={load} />}
        {rows === null && <LoadingRows label="Reading downloads…" />}
        {rows !== null && rows.length === 0 && !error && (
          <EmptyState
            title="No downloads yet"
            body="Files you download will be listed here with their progress."
          />
        )}
        {rows?.map((d) => {
          const pct = downloadPercent(d);
          const active =
            d.state === "downloading" || d.state === "paused" || d.state === "pending";
          return (
            <div
              key={d.id}
              className="flex items-center gap-3 border-b border-border/40 py-3 last:border-0"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px]" title={d.filename}>
                  {d.filename}
                </p>
                <div
                  className="nx-progress mt-1.5"
                  role="progressbar"
                  aria-label={`${d.filename} download progress`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct ?? undefined}
                  aria-valuetext={downloadSummary(d)}
                >
                  <span style={{ width: `${pct ?? 0}%` }} />
                </div>
                <p className="mt-1 text-[11px] tabular-nums text-fg-muted">
                  {downloadStateLabel(d.state)} · {downloadSummary(d)}
                </p>
              </div>
              <button
                className="nx-btn nx-btn-ghost h-7 px-2 text-[11px] disabled:opacity-40"
                disabled={!d.path}
                title={d.path ?? "The file is not on disk yet"}
                onClick={() => void nexus.downloads.open({ id: d.id })}
              >
                Show in folder
              </button>
              {d.state === "downloading" && (
                <button
                  className="nx-btn nx-btn-ghost h-7 px-2 text-[11px]"
                  aria-label={`Pause ${d.filename}`}
                  onClick={() => void act(() => nexus.downloads.pause({ id: d.id }))}
                >
                  Pause
                </button>
              )}
              {d.state === "paused" && (
                <button
                  className="nx-btn nx-btn-ghost h-7 px-2 text-[11px]"
                  aria-label={`Resume ${d.filename}`}
                  onClick={() => void act(() => nexus.downloads.resume({ id: d.id }))}
                >
                  Resume
                </button>
              )}
              {active && (
                <button
                  className="nx-btn nx-btn-ghost h-7 px-2 text-[11px]"
                  style={{ color: "rgb(var(--nx-danger))" }}
                  aria-label={`Cancel ${d.filename}`}
                  onClick={() => void act(() => nexus.downloads.cancel({ id: d.id }))}
                >
                  Cancel
                </button>
              )}
            </div>
          );
        })}
      </Card>
      {completed > 0 && (
        <button
          className="nx-btn nx-btn-ghost px-4 py-2 text-[13px]"
          onClick={() => void act(() => nexus.downloads.clear())}
        >
          Clear completed ({completed})
        </button>
      )}
    </Page>
  );
}

/* ------------------------------ themes ------------------------------ */

function ThemesPage() {
  const [themes, setThemes] = useState<Theme[]>([]);
  const [current, setCurrent] = useState<string>("");

  // NOTE: this must NOT depend on `current`. Reading it here and calling
  // setCurrent() inside the handler was an effect loop that refetched the whole
  // theme list on every click. Load once, then apply imperatively.
  useEffect(() => {
    let alive = true;
    void Promise.all([nexus.themes.list(), nexus.settings.get()])
      .then(([list, s]) => {
        if (!alive) return;
        setThemes(list);
        setCurrent(s.themeId);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  return (
    <Page title="Themes" subtitle="Every colour is applied live as CSS variables.">
      <div className="grid grid-cols-2 gap-4">
        {themes.map((t) => (
          <button
            key={t.id}
            onClick={async () => {
              const applied = await nexus.themes.apply({ id: t.id });
              applyTheme(applied);
              await nexus.settings.update({ patch: { themeId: t.id } });
              setCurrent(t.id);
            }}
            className="nx-frame nx-wire-corners overflow-hidden text-left transition-transform hover:-translate-y-0.5"
            aria-pressed={t.id === current}
            style={{
              borderColor:
                t.id === current ? "rgb(var(--nx-accent) / 0.6)" : undefined,
            }}
          >
            <div
              className="relative flex h-24 items-end gap-1.5 p-3"
              style={{
                background: `linear-gradient(150deg, rgb(${t.tokens.bg}), rgb(${t.tokens.surface2}))`,
              }}
            >
              {/* Bare motif echo of the new-tab backdrop, so the swatch reads
                  as the real thing rather than a flat colour ramp. */}
              <span
                className="pointer-events-none absolute inset-0"
                style={{
                  background: `radial-gradient(80% 90% at 18% 10%, rgb(${t.tokens.accent} / 0.30), transparent 62%), radial-gradient(70% 80% at 88% 88%, rgb(${t.tokens.accent2} / 0.28), transparent 62%)`,
                }}
              />
              {(
                [
                  ["bg", 40],
                  ["surface", 30],
                  ["accent", 20],
                  ["accent2", 14],
                  ["warning", 10],
                ] as const
              ).map(([k, h]) => (
                <div
                  key={k}
                  className="relative rounded"
                  style={{
                    width: 26,
                    height: h,
                    background: `rgb(${t.tokens[k]})`,
                    boxShadow:
                      k === "accent" || k === "accent2"
                        ? `0 0 12px rgb(${t.tokens[k]} / 0.7)`
                        : undefined,
                  }}
                />
              ))}
            </div>
            <div className="p-4">
              <p className="text-[13px] font-semibold">{t.name}</p>
              <p className="mt-0.5 text-[11px] leading-snug text-fg-muted">
                {t.description ?? `${t.variant} · by ${t.author}`}
              </p>
            </div>
          </button>
        ))}
      </div>
      <AccentPicker />
      <WallpaperPicker />
    </Page>
  );
}

/**
 * Wallpaper and motion.
 *
 * Swatches render the wallpaper class itself in a small frame, so what you pick
 * is literally what the new tab draws - no separate preview to keep in sync.
 */
function WallpaperPicker() {
  const s = useSettingsSnapshot();
  const current = s?.wallpaper ?? "aurora";

  return (
    <div className="mt-6">
      <h2 className="mb-1 text-[15px] font-semibold">Wallpaper</h2>
      <p className="mb-3 text-[12px] text-fg-muted">
        The new-tab background. Each one is drawn from the active theme&apos;s
        own accent colours, so it re-tints when you change theme.
      </p>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {WALLPAPERS.map((w) => (
          <button
            key={w.id}
            onClick={() => void patchSettings({ wallpaper: w.id })}
            aria-pressed={current === w.id}
            className="nx-frame overflow-hidden text-left transition-shadow"
            style={
              current === w.id
                ? { borderColor: "rgb(var(--nx-accent))", boxShadow: "var(--nx-shadow-glow)" }
                : undefined
            }
          >
            <div
              className={`nx-backdrop nx-wp-${w.id} static h-16 w-full`}
              aria-hidden
            >
              <span className="nx-aurora nx-aurora-a" />
              <span className="nx-aurora nx-aurora-b" />
              <span className="nx-aurora nx-aurora-c" />
              <span className="nx-gridfield" />
              <span className="nx-wp-traces" />
              <span className="nx-wp-rain" />
              <span className="nx-wp-pulse" />
            </div>
            <div className="flex items-center justify-between px-3 py-2">
              <span className="text-[12.5px] font-medium">{w.name}</span>
              {w.animated && (
                <span className="text-[9.5px] uppercase tracking-wide text-fg-muted">
                  motion
                </span>
              )}
            </div>
          </button>
        ))}
      </div>

      <label className="mt-4 flex items-center justify-between gap-4 border-t border-border/40 pt-4">
        <span className="text-[13px]">
          Reduce motion
          <span className="block text-[11px] text-fg-muted">
            Freezes the animated backgrounds. Also applied automatically when the
            system asks for reduced motion.
          </span>
        </span>
        <input
          type="checkbox"
          checked={s?.reduceMotion ?? false}
          onChange={(e) => void patchSettings({ reduceMotion: e.target.checked })}
          aria-label="Reduce motion"
          className="nx-field h-5 w-5 shrink-0 accent-[rgb(var(--nx-accent))]"
        />
      </label>
    </div>
  );
}

/**
 * Password manager.
 *
 * The list is served by `vault:list`, which never decrypts - every row shows a
 * fixed-length mask. Revealing calls `vault:reveal` for that one record, so a
 * renderer bug can leak one credential at a time rather than the whole vault.
 */
function PasswordsPage() {
  const [rows, setRows] = useState<Array<{
    id: string;
    origin: string;
    username: string;
    displayName: string | null;
    masked: string;
  }>>([]);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState({ origin: "", username: "", password: "" });
  const [vault, setVault] = useState<{
    enabled: boolean;
    backend: string;
    encryptedSecrets: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback((): void => {
    setError(null);
    void nexus.vault
      .list()
      .then((rows) => setRows(rows))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoaded(true));
    void nexus.vault.status().then(setVault).catch(() => {});
  }, []);
  useEffect(load, [load]);

  const reveal = async (id: string): Promise<void> => {
    setBusyId(id);
    setError(null);
    try {
      const { password } = await nexus.vault.reveal({ id });
      // null means the confirmation prompt was declined - keep the mask.
      if (password === null) return;
      setRevealed((p) => ({ ...p, [id]: password }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (p: { id: string; origin: string; displayName: string | null }): Promise<void> => {
    const ok = await nexus.dialogs.confirm({
      title: "Delete saved password",
      message: `Delete the saved password for ${p.displayName ?? hostOf(p.origin)}? This cannot be undone.`,
    });
    if (!ok) return;
    setBusyId(p.id);
    setError(null);
    try {
      await nexus.vault.delete({ id: p.id });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const submit = async (): Promise<void> => {
    if (!draft.origin.trim() || !draft.password) return;
    setBusy(true);
    setError(null);
    try {
      await nexus.vault.create({
        origin: draft.origin.trim(),
        username: draft.username.trim(),
        password: draft.password,
      });
      setDraft({ origin: "", username: "", password: "" });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page
      title="Password manager"
      subtitle="Credentials are encrypted at rest and decrypted only on demand."
    >
      <Card>
        <H2>Vault</H2>
        {vault && (
          <div className="grid grid-cols-3 gap-3">
            <Stat
              label="State"
              value={vault.enabled ? "Sealed" : "Off"}
            />
            <Stat label="Key stored" value={vault.backend === "safeStorage" ? "OS keychain" : "Derived"} />
            <Stat label="Records" value={vault.encryptedSecrets} />
          </div>
        )}
        <p className="mt-3 text-[11px] leading-relaxed text-fg-muted">
          Each credential is sealed with AES-256-GCM under its own IV. The data
          key is held by the operating system keychain and never written to disk.
        </p>
        {!vault?.enabled && (
          <p className="mt-2 text-[12px] text-danger">
            The vault is disabled. Enable it in Settings → Security before saving
            credentials.
          </p>
        )}
      </Card>

      <Card>
        <H2>Add a credential</H2>
        <div className="flex flex-wrap gap-3">
          <input
            value={draft.origin}
            onChange={(e) => setDraft({ ...draft, origin: e.target.value })}
            placeholder="Site (https://…)"
            aria-label="Site"
            className="nx-field h-10 min-w-[200px] flex-1 px-3 text-[13px]"
          />
          <input
            value={draft.username}
            onChange={(e) => setDraft({ ...draft, username: e.target.value })}
            placeholder="Username"
            aria-label="Username"
            className="nx-field h-10 min-w-[160px] flex-1 px-3 text-[13px]"
          />
          <input
            type="password"
            value={draft.password}
            onChange={(e) => setDraft({ ...draft, password: e.target.value })}
            placeholder="Password"
            aria-label="Password"
            className="nx-field h-10 min-w-[160px] flex-1 px-3 text-[13px]"
          />
          <button
            onClick={() => void submit()}
            disabled={!vault?.enabled || busy || !draft.origin.trim() || !draft.password}
            className="nx-btn nx-btn-primary px-4 py-2 text-[13px] disabled:opacity-50"
          >
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </Card>

      <Card>
        <H2>{`Saved (${rows.length})`}</H2>
        {error && <ErrorNotice message={error} onRetry={load} />}
        {!loaded && <LoadingRows label="Reading the vault…" />}
        {loaded && rows.length === 0 && !error && (
          <EmptyState
            title="No saved credentials"
            body="Passwords saved for this profile will appear here. Add one above."
          />
        )}
        {rows.map((p) => (
          <div
            key={p.id}
            className="flex items-center gap-3 border-b border-border/40 py-3 last:border-0"
          >
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded bg-surface-2 text-[12px] font-bold text-accent">
              {hostIcon(p.origin)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium">
                {p.displayName ?? hostOf(p.origin)}
              </p>
              <p className="truncate text-[11px] text-fg-muted">
                {p.username || "(no username)"}
              </p>
            </div>
            <span className="shrink-0 font-mono text-[12px] text-fg-muted">
              {revealed[p.id] ?? p.masked}
            </span>
            <button
              onClick={() =>
                revealed[p.id]
                  ? setRevealed((r) => {
                      const next = { ...r };
                      delete next[p.id];
                      return next;
                    })
                  : void reveal(p.id)
              }
              disabled={busyId === p.id}
              className="nx-btn nx-btn-ghost h-7 shrink-0 px-2 text-[11px] disabled:opacity-40"
              aria-label={revealed[p.id] ? `Hide password for ${p.displayName ?? p.origin}` : `Reveal password for ${p.displayName ?? p.origin}`}
            >
              {revealed[p.id] ? "Hide" : "Reveal"}
            </button>
            <button
              onClick={() => void remove(p)}
              disabled={busyId === p.id}
              aria-label={`Delete saved password for ${p.displayName ?? p.origin}`}
              title="Delete credential"
              className="nx-btn nx-btn-ghost h-7 w-7 shrink-0 disabled:opacity-40"
            >
              <IconClose className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </Card>
    </Page>
  );
}

/* ----------------------------- security ----------------------------- */

/** Firewall rules, Tor routing and fingerprinting resistance - all local. */
function SecurityCenterCard() {
  const [rules, setRules] = useState<Awaited<ReturnType<typeof nexus.firewall.list>>>([]);
  const [tor, setTor] = useState<Awaited<ReturnType<typeof nexus.tor.status>> | null>(null);
  const [fp, setFp] = useState<Awaited<ReturnType<typeof nexus.fingerprinting.status>> | null>(null);
  const [pattern, setPattern] = useState("");
  const [reason, setReason] = useState("");
  const [action, setAction] = useState<"block" | "allow">("block");
  const [isRegex, setIsRegex] = useState(false);
  const [checkUrl, setCheckUrl] = useState("");
  const [checkResult, setCheckResult] = useState<"block" | "allow" | null>(null);
  const [busy, setBusy] = useState(false);

  const load = (): void => {
    void nexus.firewall.list().then(setRules).catch(() => {});
    void nexus.tor.status().then(setTor).catch(() => {});
    void nexus.fingerprinting.status().then(setFp).catch(() => {});
  };
  useEffect(() => { load(); }, []);

  const addRule = async (): Promise<void> => {
    if (!pattern.trim()) return;
    setBusy(true);
    try {
      await nexus.firewall.add({ pattern: pattern.trim(), isRegex, action, reason: reason.trim() });
      setPattern("");
      setReason("");
      load();
    } finally {
      setBusy(false);
    }
  };

  const removeRule = async (id: string): Promise<void> => {
    await nexus.firewall.remove({ id });
    load();
  };

  const check = async (): Promise<void> => {
    if (!checkUrl.trim()) return;
    const r = await nexus.firewall.check({ url: checkUrl.trim() });
    setCheckResult(r.action);
  };

  return (
    <Card>
      <H2>Firewall &amp; private routing</H2>
      <p className="mb-3 text-[12px] text-fg-muted">
        Local rules that block tracking and telemetry before it leaves this machine.
        Nothing here is sent anywhere.
      </p>

      <div className="grid grid-cols-2 gap-3 mb-4">
        <div className="nx-frame p-3">
          <div className="text-[10px] font-bold text-fg-muted uppercase tracking-wider">Tor routing</div>
          <div className="mt-1 text-[13px] font-semibold">
            {tor ? (tor.enabled ? "Enabled" : "Off") : "Loading…"}
          </div>
          {tor?.proxy && <div className="text-[10px] text-fg-muted break-all">Proxy: {tor.proxy}</div>}
        </div>
        <div className="nx-frame p-3">
          <div className="text-[10px] font-bold text-fg-muted uppercase tracking-wider">Fingerprinting guard</div>
          <div className="mt-1 text-[13px] font-semibold">
            {fp ? (fp.enabled ? "Active" : "Off") : "Loading…"}
          </div>
          {fp && <div className="text-[10px] text-fg-muted">User-Agent reduced: {fp.reduceUserAgent ? "yes" : "no"}</div>}
        </div>
      </div>

      <div className="space-y-2 mb-4">
        <div className="text-[10px] font-bold text-fg-muted uppercase tracking-wider">Rules ({rules.length})</div>
        {rules.length === 0 ? (
          <p className="text-[12px] text-fg-muted">No rules yet.</p>
        ) : (
          rules.map((r) => (
            <div key={r.id} className="flex items-center gap-2 border-b border-border/40 py-1.5">
              <span className={`nx-badge ${r.action === "block" ? "nx-badge-danger" : "nx-badge-accent"}`}>{r.action}</span>
              <span className="flex-1 truncate text-[12px] font-mono">{r.isRegex ? "/" : ""}{r.pattern}{r.isRegex ? "/" : ""}</span>
              <span className="text-[10px] text-fg-muted hidden sm:block">{r.reason}</span>
              <button onClick={() => void removeRule(r.id)} className="nx-btn nx-btn-ghost h-6 px-2 text-[10px] text-danger/70">Remove</button>
            </div>
          ))
        )}
      </div>

      <div className="nx-frame p-3 space-y-2">
        <div className="text-[10px] font-bold text-fg-muted uppercase tracking-wider">Add a rule</div>
        <div className="flex flex-wrap gap-2">
          <input value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="Domain or pattern" className="nx-field h-8 flex-1 min-w-[160px] px-2 text-[12px]" />
          <select value={action} onChange={(e) => setAction(e.target.value as "block" | "allow")} className="nx-field h-8 w-24 px-2 text-[12px]">
            <option value="block">Block</option>
            <option value="allow">Allow</option>
          </select>
          <label className="flex items-center gap-1 text-[11px] text-fg-muted">
            <input type="checkbox" checked={isRegex} onChange={(e) => setIsRegex(e.target.checked)} className="accent-accent" /> Regex
          </label>
          <button onClick={() => void addRule()} disabled={busy || !pattern.trim()} className="nx-btn nx-btn-primary h-8 px-3 text-[11px] disabled:opacity-50">Add</button>
        </div>
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (optional)" className="nx-field h-8 w-full px-2 text-[12px]" />
      </div>

      <div className="nx-frame p-3 mt-3">
        <div className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-2">Test a URL</div>
        <div className="flex gap-2">
          <input value={checkUrl} onChange={(e) => setCheckUrl(e.target.value)} placeholder="https://example.com/track" className="nx-field h-8 flex-1 px-2 text-[12px]" />
          <button onClick={() => void check()} className="nx-btn nx-btn-ghost h-8 px-3 text-[11px]">Check</button>
        </div>
        {checkResult && (
          <div className="mt-2 text-[12px]">
            Result: <span className={checkResult === "block" ? "text-danger" : "text-accent"}>{checkResult === "block" ? "BLOCKED" : "ALLOWED"}</span>
          </div>
        )}
      </div>
    </Card>
  );
}

function SecurityPage() {
  const [s, setS] = useState<Awaited<ReturnType<typeof nexus.settings.get>> | null>(null);
  const [posture, setPosture] = useState<Awaited<ReturnType<typeof nexus.security.posture>> | null>(
    null,
  );
  const [devState, setDevState] = useState<Awaited<ReturnType<typeof nexus.devtools.state>> | null>(
    null,
  );
  const [sites, setSites] = useState<
    Array<{ origin: string; allow_scripts: number; blocked: number }>
  >([]);
  const [grants, setGrants] = useState<
    Array<{ origin: string; permission: string; granted: boolean }>
  >([]);

  /** Whichever tab is showing, so "inspect this page" has a target. */
  const activeTabForDevtools = (() => {
    try {
      const params = new URL(window.location.href).searchParams;
      return params.get("tab");
    } catch {
      return null;
    }
  })();

  const load = (): void => {
    void nexus.settings.get().then(setS);
    void nexus.security.posture().then(setPosture).catch(() => {});
    void nexus.security.sites().then(setSites).catch(() => {});
    void nexus.permission.grants().then(setGrants).catch(() => {});
    void nexus.devtools.state().then(setDevState).catch(() => {});
  };
  useEffect(load, []);

  if (!s)
    return (
      <Page title="Security">
        <LoadingRows label="Reading security settings…" />
      </Page>
    );

  const set = async (patch: Partial<typeof s>): Promise<void> => {
    setS(await nexus.settings.update({ patch }));
    setPosture(await nexus.security.posture().catch(() => null));
    setDevState(await nexus.devtools.state().catch(() => null));
  };

  const Toggle = ({
    label,
    hint,
    value,
    onToggle,
  }: {
    label: string;
    hint?: string;
    value: boolean;
    onToggle: (v: boolean) => void;
  }) => (
    <label className="flex cursor-pointer items-center justify-between gap-4 border-b border-border/40 py-3 last:border-0">
      <span className="min-w-0">
        <span className="block text-[13px]">{label}</span>
        {hint && <span className="block text-[11px] text-fg-muted">{hint}</span>}
      </span>
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => void onToggle(e.target.checked)}
        className="h-4 w-4 shrink-0 accent-[rgb(var(--nx-accent))]"
        aria-label={label}
      />
    </label>
  );

  return (
    <Page
      title="Security"
      subtitle="Every switch below is enforced on the session, not just recorded."
    >
      {posture && (
        <Card>
          <H2>Posture</H2>
          <div className="mb-4 space-y-2">
            {posture.findings.map((f) => (
              <div
                key={f.id}
                className="flex items-start gap-2.5 rounded-lg border px-3 py-2"
                style={{
                  borderColor:
                    f.severity === "critical"
                      ? "rgb(var(--nx-danger) / 0.4)"
                      : f.severity === "warn"
                        ? "rgb(var(--nx-warning) / 0.35)"
                        : "rgb(var(--nx-border))",
                  background:
                    f.severity === "critical"
                      ? "rgb(var(--nx-danger) / 0.07)"
                      : f.severity === "warn"
                        ? "rgb(var(--nx-warning) / 0.06)"
                        : "transparent",
                }}
              >
                <span
                  className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{
                    background:
                      f.severity === "critical"
                        ? "rgb(var(--nx-danger))"
                        : f.severity === "warn"
                          ? "rgb(var(--nx-warning))"
                          : "rgb(var(--nx-accent))",
                  }}
                />
                <p className="text-[12px] leading-snug">{f.message}</p>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Stat
              label="Key storage"
              value={posture.vaultBackend === "safeStorage" ? "OS keychain" : "Derived"}
            />
            <Stat label="Encrypted records" value={posture.encryptedSecrets} />
          </div>
        </Card>
      )}

      <Card>
        <H2>Encrypted vault</H2>
        <Toggle
          label="Store passwords encrypted"
          hint="AES-256-GCM, per-record IV, key held by the OS keychain"
          value={s.vaultEnabled}
          onToggle={(v) => void set({ vaultEnabled: v })}
        />
        <Toggle
          label="Confirm before revealing a password"
          hint="Ask in a native dialog before a stored secret is decrypted"
          value={s.vaultRequireRevealConfirmation}
          onToggle={(v) => void set({ vaultRequireRevealConfirmation: v })}
        />
        <label className="flex items-center justify-between gap-4 border-b border-border/40 py-3 last:border-0">
          <span className="min-w-0">
            <span className="block text-[13px]">Lock after idle</span>
            <span className="block text-[11px] text-fg-muted">
              Re-lock Nexus after this long without keyboard or mouse input.
              Needs a device passphrase; 0 disables it.
            </span>
          </span>
          <select
            value={s.vaultAutoLockSeconds}
            onChange={(e) => void set({ vaultAutoLockSeconds: Number(e.target.value) })}
            aria-label="Lock after idle"
            className="nx-field h-8 shrink-0 px-2 text-[12px]"
          >
            <option value={0}>Never</option>
            <option value={60}>1 minute</option>
            <option value={300}>5 minutes</option>
            <option value={900}>15 minutes</option>
            <option value={1800}>30 minutes</option>
            <option value={3600}>1 hour</option>
            <option value={86400}>24 hours</option>
          </select>
        </label>
        <Toggle
          label="Lock when the system sleeps or locks"
          hint="Closes the vault gate when the OS suspends or the screen locks. Needs a device passphrase."
          value={s.lockOnSystemSleep}
          onToggle={(v) => void set({ lockOnSystemSleep: v })}
        />
        <div className="flex flex-wrap gap-2 pt-3">
          <button
            onClick={async () => {
              const ok = await nexus.dialogs.confirm({
                title: "Rotate encryption key",
                message:
                  "Every stored credential will be re-encrypted under a new key. This cannot be undone.",
              });
              if (ok) {
                const r = await nexus.vault.rotateKey();
                void r;
                load();
              }
            }}
            className="nx-btn nx-btn-ghost px-3 py-1.5 text-[12px]"
          >
            Rotate key
          </button>
          <button
            onClick={async () => {
              const pass = await nexus.dialogs.prompt({
                title: "Export encrypted vault",
                message: "Choose a passphrase to encrypt the export with.",
              });
              if (!pass) return;
              const { file } = await nexus.vault.export({ passphrase: pass });
              void nexus.dialogs.alert({
                title: "Vault exported",
                message: `Written to:\n${file}`,
              });
            }}
            className="nx-btn nx-btn-ghost px-3 py-1.5 text-[12px]"
          >
            Export
          </button>
          <button
            onClick={async () => {
              const ok = await nexus.dialogs.confirm({
                title: "Destroy vault",
                message:
                  "Every stored password will be erased permanently. This cannot be undone.",
              });
              if (!ok) return;
              await nexus.vault.destroy();
              load();
            }}
            className="nx-btn px-3 py-1.5 text-[12px]"
            style={{
              background: "rgb(var(--nx-danger) / 0.12)",
              border: "1px solid rgb(var(--nx-danger) / 0.4)",
              color: "rgb(var(--nx-danger))",
            }}
          >
            Destroy vault
          </button>
        </div>
      </Card>

      <Card>
        <H2>Transport</H2>
        <Toggle
          label="HTTPS upgrade"
          hint="Rewrite http:// to https:// before the request leaves"
          value={s.httpsUpgrade}
          onToggle={(v) => void set({ httpsUpgrade: v })}
        />
        <Toggle
          label="Block mixed content"
          hint="Refuse http sub-resources on an https page"
          value={s.blockMixedContent}
          onToggle={(v) => void set({ blockMixedContent: v })}
        />
        <Toggle
          label="Block all insecure content"
          hint="Refuse every http:// sub-resource, not just mixed ones"
          value={s.blockInsecureContent}
          onToggle={(v) => void set({ blockInsecureContent: v })}
        />
        <Toggle
          label="Restrict WebRTC"
          hint="Stop pages enumerating local IP addresses"
          value={s.blockWebRTC}
          onToggle={(v) => void set({ blockWebRTC: v })}
        />
        <Toggle
          label="Privacy leak notifications"
          hint="Show a pop-up when a credential is revealed, autofilled, or a sensitive URL is stored"
          value={s.privacyNotificationsEnabled}
          onToggle={(v) => void set({ privacyNotificationsEnabled: v })}
        />
        <Toggle
          label="Tor private browsing"
          hint="Route traffic through a local Tor SOCKS5 proxy (127.0.0.1:9050 by default)"
          value={s.torEnabled}
          onToggle={(v) => void set({ torEnabled: v })}
        />
        <Toggle
          label="Fingerprinting protection"
          hint="Add noise to canvas, audio, and WebGL so sites cannot build a stable device fingerprint"
          value={s.fingerprintingProtection}
          onToggle={(v) => void set({ fingerprintingProtection: v })}
        />
        <Toggle
          label="Reduce User-Agent"
          hint="Report a generic browser string so sites cannot identify your OS or version"
          value={s.reduceUserAgent}
          onToggle={(v) => void set({ reduceUserAgent: v })}
        />
      </Card>

      <Card>
        <H2>Privacy headers</H2>
        <label className="flex items-center justify-between gap-4 border-b border-border/40 py-3">
          <span className="text-[13px]">Referrer policy</span>
          <select
            value={s.referrerPolicy}
            onChange={(e) =>
              void set({
                referrerPolicy: e.target.value as typeof s.referrerPolicy,
              })
            }
            aria-label="Referrer policy"
            className="nx-field h-9 min-w-[200px] shrink-0 px-3 text-[13px]"
          >
            <option value="strict-origin-when-cross-origin">Origin only, cross-site</option>
            <option value="origin">Origin only</option>
            <option value="no-referrer">Never send</option>
          </select>
        </label>
        <Toggle
          label="Send Do Not Track and Global Privacy Control"
          value={s.sendDoNotTrack}
          onToggle={(v) => void set({ sendDoNotTrack: v })}
        />
        <Toggle
          label="Require a secure context for camera, mic and location"
          value={s.requireSecureContextForSensitiveApi}
          onToggle={(v) => void set({ requireSecureContextForSensitiveApi: v })}
        />
      </Card>

      <Card>
        <H2>Cookies</H2>
        <label className="flex items-center justify-between gap-4 border-b border-border/40 py-3">
          <span className="text-[13px]">Third-party cookies</span>
          <select
            value={s.cookiePolicy}
            onChange={(e) =>
              void set({ cookiePolicy: e.target.value as typeof s.cookiePolicy })
            }
            aria-label="Cookie policy"
            className="nx-field h-9 min-w-[160px] shrink-0 px-3 text-[13px]"
          >
            <option value="allow">Allow</option>
            <option value="block-third-party">Block</option>
            <option value="block-all">Block all</option>
          </select>
        </label>
        <p className="mt-3 text-[12px] text-fg-muted">
          Sites with per-origin overrides: {sites.length}
        </p>
        {sites.map((site) => (
          <div key={site.origin} className="flex items-center gap-2 py-1.5">
            <span className="min-w-0 flex-1 truncate text-[12px]">{site.origin}</span>
            {site.blocked ? (
              <span className="text-[10px] text-danger">blocked</span>
            ) : (
              <span className="text-[10px] text-fg-muted">allowed</span>
            )}
            <button
              onClick={async () => {
                await nexus.security.setSite({ origin: site.origin, blocked: !site.blocked });
                load();
              }}
              className="nx-btn nx-btn-ghost h-6 shrink-0 px-2 text-[10.5px]"
            >
              {site.blocked ? "Unblock" : "Block"}
            </button>
          </div>
        ))}
      </Card>

      <Card>
        <H2>Permissions</H2>
        <p className="mb-3 text-[11.5px] leading-relaxed text-fg-muted">
          Every decision you have made about what a site may do. Revoking a
          grant takes effect immediately and the site will ask again.
        </p>

        {grants.length === 0 && (
          <p className="text-[12.5px] text-fg-muted">
            No saved decisions yet. Nexus asks before granting anything.
          </p>
        )}

        {grants.map((g) => (
          <div
            key={`${g.origin}:${g.permission}`}
            className="flex items-center gap-2 border-b border-border/40 py-1.5 last:border-0"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12px]">{g.origin}</span>
              <span className="block text-[10.5px] text-fg-muted">
                {g.permission}
              </span>
            </span>
            <span
              className="shrink-0 text-[10px]"
              style={{
                color: g.granted ? "rgb(var(--nx-accent))" : "rgb(var(--nx-danger))",
              }}
            >
              {g.granted ? "allowed" : "blocked"}
            </span>
            <button
              onClick={async () => {
                await nexus.permission.forget({ origin: g.origin });
                load();
              }}
              className="nx-btn nx-btn-ghost h-6 shrink-0 px-2 text-[10.5px]"
            >
              Revoke
            </button>
          </div>
        ))}
      </Card>

      <Card>
        <H2>Storage</H2>
        <p className="mb-3 text-[12px] text-fg-muted">
          {s.storageCacheLimitBytes > 0
            ? `Cache ceiling: ${Math.round(s.storageCacheLimitBytes / 1048576)} MB`
            : "Cache ceiling: browser default"}
        </p>
        <button
          onClick={() => void nexus.security.revealStorage()}
          className="nx-btn nx-btn-ghost px-3 py-2 text-[12px]"
        >
          Reveal profile folder
        </button>
      </Card>

      <Card>
        <H2>Developer</H2>
        <Toggle
          label="Built-in developer tools"
          hint="Inspect the browser UI and any page. On by default in development builds."
          value={s.devToolsEnabled}
          onToggle={(v) => void set({ devToolsEnabled: v })}
        />

        {devState && (
          <div className="mt-3 space-y-2">
            <div className="flex items-center gap-2">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{
                  background: devState.integrityOk
                    ? "rgb(var(--nx-accent))"
                    : "rgb(var(--nx-danger))",
                  boxShadow: `0 0 8px ${devState.integrityOk ? "rgb(var(--nx-accent))" : "rgb(var(--nx-danger))"}`,
                }}
              />
              <span className="text-[11.5px]">
                {devState.integrityOk
                  ? `Build verified · ${devState.integrityChecked} files`
                  : "Build integrity FAILED"}
              </span>
            </div>

            {devState.integrityDetail.map((d) => (
              <p key={d} className="text-[11px] text-danger">
                {d}
              </p>
            ))}

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                onClick={async () => {
                  const r = await nexus.devtools.open({ tabId: null });
                  if (r.reason) {
                    await nexus.dialogs.alert({ title: "DevTools", message: r.reason });
                  }
                }}
                className="nx-btn nx-btn-ghost px-3 py-1.5 text-[12px]"
              >
                Inspect the browser UI
              </button>
              <button
                onClick={async () => {
                  const r = await nexus.devtools.open({ tabId: activeTabForDevtools });
                  if (r.reason) {
                    await nexus.dialogs.alert({ title: "DevTools", message: r.reason });
                  }
                }}
                className="nx-btn nx-btn-ghost px-3 py-1.5 text-[12px]"
              >
                Inspect this page
              </button>
            </div>
          </div>
        )}
      </Card>

      <SecurityCenterCard />
    </Page>
  );
}

/* ------------------------------ addons ------------------------------ */

function AddonsPage() {
  const [addons, setAddons] = useState<Addon[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback((): void => {
    setError(null);
    void nexus.addons
      .list()
      .then(setAddons)
      .catch((err: unknown) => {
        setAddons([]);
        setError(err instanceof Error ? err.message : String(err));
      });
  }, []);
  useEffect(load, [load]);

  return (
    <Page title="Addons" subtitle="Small extensions that add capability to Nexus.">
      <Card>
        {error && <ErrorNotice message={error} onRetry={load} />}
        {addons === null && <LoadingRows label="Reading installed addons…" />}
        {addons !== null && addons.length === 0 && !error && (
          <EmptyState
            title="No addons installed"
            body="Use the loader below to add an extension from disk."
          />
        )}
        {addons?.map((a) => (
          <div
            key={a.id}
            className="flex items-center gap-3 border-b border-border/40 py-3 last:border-0"
          >
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold">{a.name}</p>
              <p className="text-[11px] text-fg-muted">
                {a.description ?? ""} v{a.version}
              </p>
              <p className="mt-1 flex flex-wrap gap-1">
                {a.permissions.map((p) => (
                  <span
                    key={p}
                    className="rounded border border-border px-1.5 text-[10px] text-fg-muted"
                  >
                    {p}
                  </span>
                ))}
              </p>
            </div>
            <button
              className="nx-btn px-3 py-1.5 text-[12px]"
              style={{
                background: a.enabled
                  ? "rgb(var(--nx-accent) / 0.15)"
                  : "transparent",
                border: `1px solid rgb(var(--nx-accent) / ${a.enabled ? 0.45 : 0.18})`,
                color: a.enabled ? "rgb(var(--nx-accent))" : "rgb(var(--nx-fg-muted))",
              }}
              onClick={async () => {
                await nexus.addons.setEnabled({ id: a.id, enabled: !a.enabled });
                load();
              }}
            >
              {a.enabled ? "Enabled" : "Enable"}
            </button>
            {/* Only unpacked extensions can be removed. Built-ins ship with
                the browser and have no folder behind them. */}
            {a.source && (
              <button
                className="nx-btn nx-btn-ghost h-7 w-7 shrink-0 text-[11px]"
                style={{ color: "rgb(var(--nx-danger))" }}
                aria-label={`Remove ${a.name}`}
                onClick={async () => {
                  const ok = await nexus.dialogs.confirm({
                    title: `Remove "${a.name}"?`,
                    message:
                      "The extension is removed from Nexus. Its folder on disk is left untouched.",
                  });
                  if (!ok) return;
                  await nexus.addons.uninstall({ id: a.id });
                  load();
                }}
              >
                <IconClose className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ))}
      </Card>

      <ExtensionLoader onChanged={load} />
    </Page>
  );
}

/**
 * Install an unpacked extension from a folder.
 *
 * Inspect-then-install rather than install-directly, because a manifest can ask
 * for permissions and a user deserves to see them before anything is written.
 */
function ExtensionLoader({ onChanged }: { onChanged: () => void }) {
  const [dir, setDir] = useState("");
  const [inspected, setInspected] = useState<{
    name: string;
    version: string;
    description: string | null;
    permissions: string[];
    contentScripts: number;
    backgroundDeclared: boolean;
  } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <div className="mt-6">
      <h2 className="mb-1 text-[15px] font-semibold">Load unpacked extension</h2>
      <p className="mb-3 text-[12px] text-fg-muted">
        Point at a folder containing a <code className="text-accent">manifest.json</code>.
        Content scripts run in an isolated world your page cannot see.
      </p>

      <div className="flex gap-2">
        <input
          value={dir}
          onChange={(e) => setDir(e.target.value)}
          placeholder="C:\\path\\to\\extension"
          aria-label="Extension folder"
          className="nx-field h-9 min-w-0 flex-1 px-3 font-mono text-[11.5px]"
        />
        <button
          disabled={busy || !dir.trim()}
          onClick={async () => {
            setBusy(true);
            setError("");
            setInspected(null);
            try {
              setInspected(await nexus.addons.inspect({ dir: dir.trim() }));
            } catch (err) {
              setError(String(err instanceof Error ? err.message : err));
            } finally {
              setBusy(false);
            }
          }}
          className="nx-btn nx-btn-ghost h-9 shrink-0 px-3 text-[12px] disabled:opacity-50"
        >
          Inspect
        </button>
      </div>

      {error && (
        <p
          className="mt-3 px-3 py-2 text-[12px]"
          style={{ color: "rgb(var(--nx-danger))" }}
          role="alert"
        >
          {error}
        </p>
      )}

      {inspected && (
        <div className="nx-frame mt-3 p-3">
          <p className="text-[13px] font-semibold">
            {inspected.name}{" "}
            <span className="text-[11px] font-normal text-fg-muted">
              v{inspected.version}
            </span>
          </p>
          {inspected.description && (
            <p className="mt-1 text-[11.5px] text-fg-muted">{inspected.description}</p>
          )}

          <p className="mt-2 text-[11px]">
            <span className="text-fg-muted">Permissions: </span>
            {inspected.permissions.length
              ? inspected.permissions.join(", ")
              : "none requested"}
          </p>
          <p className="text-[11px]">
            <span className="text-fg-muted">Content scripts: </span>
            {inspected.contentScripts}
          </p>

          {inspected.backgroundDeclared && (
            <p
              className="mt-2 px-2.5 py-2 text-[11.5px]"
              style={{ color: "rgb(var(--nx-warning))" }}
            >
              This extension declares a background script. Nexus will load it
              but will not run it: a real browser sandboxes background pages, and
              running one here would give it the vault key and every cookie in
              the profile.
            </p>
          )}

          <button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await nexus.addons.install({ dir: dir.trim() });
                setInspected(null);
                setDir("");
                onChanged();
              } catch (err) {
                setError(String(err instanceof Error ? err.message : err));
              } finally {
                setBusy(false);
              }
            }}
            className="nx-btn nx-btn-primary mt-3 h-9 px-4 text-[12px] disabled:opacity-50"
          >
            Install
          </button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------ spaces ------------------------------ */

function SpacesPage() {
  const [spaces, setSpaces] = useState<Workspace[]>([]);
  const [profileId, setProfileId] = useState("default");

  // Resolve the real profile id first, then load against it. Previously this
  // effect called load(profileId) using the value captured before setProfileId
  // had settled, so the first render always queried the wrong profile.
  useEffect(() => {
    let alive = true;
    void nexus.workspaces
      .list({ profileId })
      .then((w) => {
        if (!alive) return;
        setSpaces(w);
        const real = w[0]?.profileId;
        if (real && real !== profileId) setProfileId(real);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [profileId]);

  return (
    <Page title="Spaces" subtitle="Separate containers of tabs for work, play and everything between.">
      <Card>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {spaces.map((s) => (
            <div key={s.id} className="nx-frame nx-wire-notch nx-wire-corners p-3">
              <span
                className="mb-3 block h-1 w-full rounded"
                style={{
                  background: `linear-gradient(90deg, ${s.color}, transparent)`,
                  boxShadow: `0 0 10px ${s.color}`,
                }}
              />
              <input
                defaultValue={s.name}
                onBlur={async (e) => {
                  const name = e.target.value.trim();
                  if (!name || name === s.name) return;
                  await nexus.workspaces.update({
                    workspaceId: s.id,
                    patch: { name },
                  });
                  setSpaces(await nexus.workspaces.list({ profileId }));
                }}
                aria-label={`Name for ${s.name}`}
                className="nx-field h-8 w-full px-2 text-[13px]"
              />
              <p className="mt-2 text-[11px] text-fg-muted">
                {s.tabIds.length} tab{s.tabIds.length === 1 ? "" : "s"}
              </p>
            </div>
          ))}

          <button
            className="nx-frame nx-wire-notch nx-wire-corners flex min-h-[100px] items-center justify-center text-[12px] text-fg-muted transition-colors hover:text-accent"
            onClick={async () => {
              await nexus.workspaces.create({
                profileId,
                name: `Space ${spaces.length + 1}`,
              });
              setSpaces(await nexus.workspaces.list({ profileId }));
            }}
          >
            + New space
          </button>
        </div>
      </Card>
    </Page>
  );
}

/* -------------------------------- AI -------------------------------- */

function AiPage() {
  const [providers, setProviders] = useState<
    Array<{ id: string; name: string; type: string; enabled: boolean }>
  >([]);
  const [providerId, setProviderId] = useState("");
  const [model, setModel] = useState("");
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Array<{ role: string; content: string }>>([]);
  const [busy, setBusy] = useState(false);
  /*
   * The chat this conversation belongs to.
   *
   * Kept so a follow-up message continues the same chat rather than starting a
   * new one, and so the history can mark which conversation is open.
   */
  const [chatId, setChatId] = useState<string | null>(null);
  const [history, setHistory] = useState<
    Array<{ id: string; title: string; updatedAt: Date }>
  >([]);

  const loadHistory = useCallback(() => {
    void nexus.ai
      .chats()
      .then((c) =>
        setHistory(c.map((x) => ({ id: x.id, title: x.title, updatedAt: x.updatedAt }))),
      )
      .catch(() => {});
  }, []);
  useEffect(loadHistory, [loadHistory]);

  useEffect(() => {
    void nexus.ai.providers().then((p) => {
      setProviders(p);
      const local = p.find((x) => x.type === "ollama") ?? p[0];
      if (local) {
        setProviderId(local.id);
        setModel(local.defaultModel ?? "");
      }
    });
  }, []);

  /** Open a past conversation and put its messages back on screen. */
  const openChat = async (id: string): Promise<void> => {
    const all = await nexus.ai.chats().catch(() => []);
    const chat = all.find((c) => c.id === id);
    if (!chat) return;
    setChatId(chat.id);
    setMessages(chat.messages.map((m) => ({ role: m.role, content: m.content })));
    setProviderId(chat.providerId);
    setModel(chat.model);
  };

  const newChat = (): void => {
    setChatId(null);
    setMessages([]);
  };

  const send = async (): Promise<void> => {
    if (!input.trim() || !providerId) return;
    const next = [...messages, { role: "user", content: input }];
    setMessages(next);
    setInput("");
    setBusy(true);
    try {
      const res = await nexus.ai.chat({
        chatId: chatId,
        providerId,
        model,
        messages: next.map((m) => ({ role: m.role as "user" | "assistant", content: m.content })),
      });
      setChatId(res.chatId);
      setMessages([...next, { role: "assistant", content: res.content }]);
      loadHistory();
    } catch (err) {
      setMessages([
        ...next,
        {
          role: "assistant",
          content: `Could not reach the provider: ${String(err)}`,
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title="AI assistant" subtitle="Runs on Ollama locally, or against a provider you configure.">
      <Card>
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={providerId}
            onChange={(e) => setProviderId(e.target.value)}
            aria-label="AI provider"
            className="nx-field h-9 px-3 text-[13px]"
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <input
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="model"
            aria-label="Model"
            className="nx-field h-9 flex-1 px-3 text-[13px]"
          />
        </div>
      </Card>

      <Card>
        <div className="nx-scrollbar-y max-h-[46vh] space-y-3 overflow-y-auto">
          {messages.length === 0 && (
            <p className="text-sm text-fg-muted">
              Ask a question about the page you are on.
            </p>
          )}          {messages.map((m, i) => (
            <div
              key={i}
              className="nx-panel p-3"
              style={{
                borderColor:
                  m.role === "user" ? "rgb(var(--nx-accent) / 0.35)" : undefined,
              }}
            >
              <p className="mb-1 text-[10px] uppercase tracking-widest text-fg-muted">
                {m.role}
              </p>
              <p className="whitespace-pre-wrap text-[13px]">{m.content}</p>
            </div>
          ))}
          {busy && <p className="text-sm text-fg-muted">Thinking…</p>}
        </div>

        <form
          className="mt-4 flex gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask anything…"
            aria-label="Message the assistant"
            className="nx-field h-10 flex-1 px-3 text-[13px]"
          />
          <button type="submit" className="nx-btn nx-btn-primary px-5 py-2 text-[13px]">
            Send
          </button>
        </form>
      </Card>

      {/* Past conversations. The assistant records every exchange, so without
          this the record exists but the user cannot get back to it. */}
      {history.length > 0 && (
        <Card>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-[0.22em] text-accent">
              Past conversations
            </span>
            <button
              onClick={newChat}
              className="nx-btn nx-btn-ghost px-2 py-1 text-[11px]"
              title="Start a new conversation"
            >
              New chat
            </button>
          </div>
          <div className="nx-scrollbar-y max-h-[30vh] space-y-1 overflow-y-auto">
            {history.map((h) => (
              <button
                key={h.id}
                onClick={() => void openChat(h.id)}
                className="block w-full rounded-md px-2 py-1.5 text-left transition-colors hover:bg-surface-2"
                style={{
                  background: h.id === chatId ? "rgb(var(--nx-accent) / 0.12)" : undefined,
                }}
              >
                <span className="block truncate text-[12.5px]">{h.title}</span>
                <span className="block text-[10.5px] text-fg-muted">
                  {new Date(h.updatedAt).toLocaleString()}
                </span>
              </button>
            ))}
          </div>
        </Card>
      )}
    </Page>
  );
}

/* ----------------------------- settings ----------------------------- */

/** Configure the optional update + sync backend domain. Off by default. */
function BackendCard() {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof nexus.backend.status>> | null>(null);
  const [domain, setDomain] = useState("");
  const [message, setMessage] = useState("");
  const [checking, setChecking] = useState(false);
  const [updateResult, setUpdateResult] = useState<Awaited<ReturnType<typeof nexus.backend.checkUpdate>> | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<Awaited<ReturnType<typeof nexus.backend.syncStatus>> | null>(null);

  const load = (): void => {
    void nexus.backend.status().then((st) => {
      setStatus(st);
      setDomain(st.domain);
    }).catch(() => {});
    void nexus.backend.syncStatus().then(setSyncStatus).catch(() => {});
  };
  useEffect(() => { load(); }, []);

  const applyDomain = async (): Promise<void> => {
    const r = await nexus.backend.setDomain({ domain });
    setMessage(r.ok ? `Backend set to ${r.domain}` : r.reason || "Invalid domain");
    load();
  };

  const toggle = async (patch: {
    enabled?: boolean;
    updateEnabled?: boolean;
    syncEnabled?: boolean;
  }): Promise<void> => {
    await nexus.backend.setEnabled(patch);
    load();
  };

  const check = async (): Promise<void> => {
    setChecking(true);
    setUpdateError(null);
    try {
      setUpdateResult(await nexus.backend.checkUpdate());
    } catch (err) {
      setUpdateResult(null);
      setUpdateError(err instanceof Error ? err.message : String(err));
    } finally {
      setChecking(false);
    }
  };

  return (
    <Card>
      <H2>Backend · updates &amp; sync</H2>
      <p className="mb-3 text-[12px] text-fg-muted">
        Nexus is local-first and silent. A backend is only contacted if you turn it on
        below. No telemetry or device identifiers are ever sent.
      </p>
      {!status ? (
        <LoadingRows label="Reading backend status…" />
      ) : (
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-fg-muted">
              Backend domain
            </label>
            <div className="flex gap-2">
              <input
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="api.nexusbrowser.dev"
                className="nx-field h-9 flex-1 px-3 text-[12px]"
                aria-label="Backend domain"
              />
              <button onClick={() => void applyDomain()} className="nx-btn nx-btn-secondary h-9 px-3 text-[12px]">Apply</button>
            </div>
            {message && <p className="mt-1 text-[11px] text-fg-muted">{message}</p>}
            <div className="mt-1.5 space-y-0.5 text-[10px] text-fg-muted">
              <div className={status.valid ? "text-accent" : "text-danger"}>
                {status.valid ? "Hostname is valid" : "Hostname is invalid"}
              </div>
              <div className="break-all">Updates: {status.endpoints.update}latest.yml</div>
              <div className="break-all">Sync: {status.endpoints.sync}</div>
            </div>
          </div>

          <div className="border-t border-border/40 pt-2 space-y-1">
            {([
              ["Enable backend", "Master switch. Off means no backend request of any kind is made.", status.enabled, "enabled"],
              ["Check for updates", `Fetch ${status.endpoints.update}latest.yml when you click the button.`, status.updateEnabled, "updateEnabled"],
              ["Account & history sync", "Allow syncing against the backend when an account is signed in.", status.syncEnabled, "syncEnabled"],
            ] as const).map(([label, hint, value, key]) => (
              <label key={key} className="flex cursor-pointer items-center justify-between gap-4 border-b border-border/40 py-3 last:border-0">
                <span className="min-w-0">
                  <span className="block text-[13px]">{label}</span>
                  <span className="block text-[11px] text-fg-muted">{hint}</span>
                </span>
                <input
                  type="checkbox"
                  checked={value}
                  onChange={(e) => void toggle({ [key]: e.target.checked })}
                  className="h-4 w-4 shrink-0 accent-[rgb(var(--nx-accent))]"
                  aria-label={label}
                />
              </label>
            ))}
          </div>

          {syncStatus && (
            <div className="border-t border-border/40 pt-2 text-[11px] text-fg-muted">
              Sync: <span className="text-fg">{syncStatus.status}</span>
              {syncStatus.lastSyncAt
                ? ` · last ${new Date(syncStatus.lastSyncAt).toLocaleString()}`
                : ""}
            </div>
          )}

          <div className="border-t border-border/40 pt-3">
            <button
              onClick={() => void check()}
              disabled={checking}
              className="nx-btn nx-btn-ghost px-3 py-1.5 text-[12px] disabled:opacity-50"
            >
              {checking ? "Checking…" : "Check for updates"}
            </button>
            {updateError && (
              <p className="mt-2 text-[12px] text-danger" role="alert">{updateError}</p>
            )}
            {updateResult && (
              <p className="mt-2 text-[12px]">
                {updateResult.reason ? (
                  <span className="text-fg-muted">{updateResult.reason}</span>
                ) : updateResult.available ? (
                  <span className="text-accent">Update available: v{updateResult.version}</span>
                ) : (
                  <span className="text-fg-muted">Up to date (v{updateResult.version}).</span>
                )}
              </p>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

/**
 * A URL setting with its own draft state.
 *
 * The draft is local so a half-typed URL is never written, and the error is
 * shown next to the field instead of failing silently. Save normalises the
 * value first - the same rule the main process applies on the way out.
 */
function UrlSetting({
  label,
  hint,
  value,
  placeholder,
  onSave,
  onReset,
}: {
  label: string;
  hint: string;
  value: string;
  placeholder: string;
  onSave: (next: string) => Promise<void>;
  onReset?: () => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = async (): Promise<void> => {
    const normalized = normalizeNewTabUrl(draft ?? value);
    if (!normalized) {
      setError("Enter an http(s) address, or a nexus:// page that exists.");
      return;
    }
    try {
      await onSave(normalized);
      setDraft(null);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="border-b border-border/40 py-3">
      <span className="block text-[13px]">{label}</span>
      <span className="block text-[11px] text-fg-muted">{hint}</span>
      <div className="mt-2 flex gap-2">
        <input
          value={draft ?? value}
          onChange={(e) => {
            setDraft(e.target.value);
            setError(null);
          }}
          placeholder={placeholder}
          aria-label={label}
          className="nx-field h-9 min-w-0 flex-1 px-3 text-[12px]"
        />
        <button
          onClick={() => void save()}
          className="nx-btn nx-btn-primary h-9 shrink-0 px-3 text-[12px]"
        >
          Save
        </button>
        {onReset && (
          <button
            onClick={() => {
              setDraft(null);
              setError(null);
              onReset();
            }}
            className="nx-btn nx-btn-ghost h-9 shrink-0 px-3 text-[12px]"
          >
            Reset
          </button>
        )}
      </div>
      {error && <p className="mt-1.5 text-[11px] text-danger">{error}</p>}
    </div>
  );
}

function SettingsPage() {
  const [s, setS] = useState<Awaited<ReturnType<typeof nexus.settings.get>> | null>(
    null,
  );
  const [acc, setAcc] = useState<{ signedIn: boolean; email: string | null }>({
    signedIn: false,
    email: null,
  });
  const [themes, setThemes] = useState<Theme[]>([]);
  /**
   * The warm-renderer slider is a draft while it is being dragged.
   *
   * Persisting on every change meant one IPC write and one settings round
   * trip per pixel of the drag. The value is committed on release (or blur),
   * so the number still updates live but the disk sees one write.
   */
  const [ramDraft, setRamDraft] = useState<number | null>(null);
  /**
   * The per-site display preferences.
   *
   * A zoom you cannot undo is a zoom you are stuck with, so the settings
   * page lists the sites that have one and offers to forget them.
   */
  const [siteDisplay, setSiteDisplay] = useState<
    Array<{ origin: string; zoom: number; desktop: boolean }>
  >([]);

  const refreshSiteDisplay = useCallback((): void => {
    void nexus.site
      .listDisplay()
      .then((rows) =>
        setSiteDisplay(
          rows.map((r) => ({ origin: r.origin, zoom: r.zoom, desktop: r.desktop })),
        ),
      )
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshSiteDisplay();
  }, [refreshSiteDisplay]);

  /**
   * Whether a Blood executable exists on this machine, and which version.
   * The toggle above it is meaningless without this: enabling the engine
   * with no binary installed would only ever produce errors in previews.
   */
  const [bloodStatus, setBloodStatus] = useState<{
    available: boolean;
    version: string | null;
  } | null>(null);

  useEffect(() => {
    void nexus.settings.get().then(setS);
    void nexus.google.status().then(setAcc);
    void nexus.themes.list().then(setThemes).catch(() => {});
    void nexus.blood
      .status()
      .then((st) => setBloodStatus({ available: st.available, version: st.version }))
      .catch(() => {});
  }, []);

  if (!s)
    return (
      <Page title="Settings">
        <LoadingRows label="Reading your settings…" />
      </Page>
    );

  const set = async (patch: Partial<typeof s>): Promise<void> => {
    setS(await nexus.settings.update({ patch }));
  };

  const Toggle = ({
    label,
    hint,
    value,
    onToggle,
  }: {
    label: string;
    hint?: string;
    value: boolean;
    onToggle: (v: boolean) => void;
  }) => (
    <label className="flex cursor-pointer items-center justify-between gap-4 border-b border-border/40 py-3 last:border-0">
      <span className="min-w-0">
        <span className="block text-[13px]">{label}</span>
        {hint && <span className="block text-[11px] text-fg-muted">{hint}</span>}
      </span>
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => void onToggle(e.target.checked)}
        className="h-4 w-4 shrink-0 accent-[rgb(var(--nx-accent))]"
        aria-label={label}
      />
    </label>
  );

  return (
    <Page title="Settings">
      <Card>
        <H2>Google account</H2>
        {acc.signedIn ? (
          <div className="flex items-center justify-between">
            <span className="truncate text-[13px]">{acc.email}</span>
            <button
              className="nx-btn nx-btn-ghost shrink-0 px-3 py-1.5 text-[12px]"
              onClick={async () => {
                setAcc(await nexus.google.signOut());
              }}
            >
              Sign out
            </button>
          </div>
        ) : (
          <p className="text-[13px] text-fg-muted">
            Not signed in. Set <code>NEXUS_GOOGLE_CLIENT_ID</code> to enable Google
            sign-in for sync and cross-device history.
          </p>
        )}
      </Card>

      <BackendCard />

      <Card>
        <H2>Appearance</H2>
        <label className="flex items-center justify-between gap-4 border-b border-border/40 py-3">
          <span className="text-[13px]">Theme</span>
          <select
            value={s.themeId}
            onChange={async (e) => {
              const id = e.target.value;
              // Apply immediately so the change is visible while the
              // settings write is still in flight.
              const picked = themes.find((t) => t.id === id);
              if (picked) applyTheme(picked);
              await set({ themeId: id });
            }}
            aria-label="Theme"
            className="nx-field h-9 min-w-[160px] shrink-0 px-3 text-[13px]"
          >
            {themes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <Toggle
          label="Sidebar"
          value={s.sidebarOpen}
          onToggle={(v) => void set({ sidebarOpen: v })}
        />
        <Toggle
          label="Vertical tabs"
          hint="Move tabs into a collapsible side rail"
          value={s.verticalTabs}
          onToggle={(v) => void set({ verticalTabs: v })}
        />
      </Card>

      <Card>
        <H2>Performance and memory</H2>
        <Toggle
          label="Eco Mode"
          hint="Discard background tab renderers more aggressively"
          value={s.ecoMode}
          onToggle={(v) => void set({ ecoMode: v })}
        />
        <label className="flex items-center justify-between gap-4 border-b border-border/40 py-3">
          <span className="min-w-0">
            <span className="block text-[13px]">Warm renderer cap</span>
            <span className="block text-[11px] text-fg-muted">
              How many background tabs keep a live renderer
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <input
              type="range"
              min={1}
              max={20}
              step={1}
              value={ramDraft ?? s.ramCap}
              onChange={(e) => setRamDraft(Number(e.target.value))}
              onPointerUp={() => {
                if (ramDraft === null) return;
                void set({ ramCap: ramDraft });
                setRamDraft(null);
              }}
              onKeyUp={() => {
                if (ramDraft === null) return;
                void set({ ramCap: ramDraft });
                setRamDraft(null);
              }}
              onBlur={() => {
                if (ramDraft === null) return;
                void set({ ramCap: ramDraft });
                setRamDraft(null);
              }}
              aria-label="Warm renderer cap"
              className="w-32 accent-[rgb(var(--nx-accent))]"
            />
            <span className="w-6 text-right text-[13px] font-semibold tabular-nums text-accent">
              {ramDraft ?? s.ramCap}
            </span>
          </span>
        </label>
        <Toggle
          label="Low power mode"
          hint="Drop the frosted-glass effects and the ambient animations"
          value={s.lowPowerMode}
          onToggle={(v) => void set({ lowPowerMode: v })}
        />
        <Toggle
          label="Blood headless engine"
          hint="Render bookmark previews and sleeping-tab thumbnails without opening a Chromium tab. Off by default: Blood is pre-alpha and unaudited, and is never used for sign-in, the vault, or logged-in pages."
          value={s.bloodEngineEnabled}
          onToggle={(v) => void set({ bloodEngineEnabled: v })}
        />
        <p className="border-b border-border/40 py-2 text-[11px] text-fg-muted">
          {bloodStatus === null
            ? "Checking for a Blood executable…"
            : bloodStatus.available
              ? `Found Blood${bloodStatus.version ? ` v${bloodStatus.version}` : ""} on this machine.`
              : "No Blood executable found. Run `npm run fetch:blood` in a Nexus checkout, install Blood Browser, or set NEXUS_BLOOD_PATH."}
        </p>
        <label className="flex items-center justify-between gap-4 border-b border-border/40 py-3">
          <span className="min-w-0">
            <span className="block text-[13px]">Sleep idle tabs</span>
            <span className="block text-[11px] text-fg-muted">
              Put a background tab to sleep after this many minutes without
              being used. A sleeping tab keeps its place in the strip but stops
              running entirely.
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <select
              value={s.autoSleepMinutes}
              onChange={(e) =>
                void set({ autoSleepMinutes: Number(e.target.value) })
              }
              aria-label="Sleep idle tabs after"
              className="nx-field h-8 px-2 text-[12px]"
            >
              <option value={0}>Never</option>
              <option value={1}>1 minute</option>
              <option value={5}>5 minutes</option>
              <option value={15}>15 minutes</option>
              <option value={30}>30 minutes</option>
            </select>
          </span>
        </label>
      </Card>

      {/*
        The per-site display preferences.

        A list of the sites that have been zoomed or asked for the desktop
        layout, and a way to forget them. A zoom you cannot undo is a zoom
        you are stuck with.
      */}
      <Card>
        <H2>Per-site settings</H2>
        {siteDisplay.length === 0 ? (
          <p className="py-3 text-[12px] text-fg-muted">
            No site has been given a zoom or asked for the desktop layout yet.
          </p>
        ) : (
          siteDisplay.map((row) => (
            <div
              key={row.origin}
              className="flex items-center gap-3 border-b border-border/40 py-2.5 last:border-b-0"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px]">{row.origin}</span>
                <span className="block text-[11px] text-fg-muted">
                  {row.zoom !== 1 && `Zoom ${Math.round(row.zoom * 100)}%`}
                  {row.zoom !== 1 && row.desktop && " · "}
                  {row.desktop && "Desktop layout"}
                  {row.zoom === 1 && !row.desktop && "Default"}
                </span>
              </span>
              <button
                onClick={() =>
                  void nexus.site
                    .clearDisplay({ host: row.origin })
                    .then(refreshSiteDisplay)
                }
                className="nx-btn nx-btn-ghost h-6 shrink-0 px-2 text-[11px]"
              >
                Forget
              </button>
            </div>
          ))
        )}
      </Card>

      <Card>
        <H2>Privacy and protection</H2>
        <Toggle
          label="Nexus Shield"
          hint="Block ads and trackers from local filter lists"
          value={s.contentBlockingEnabled}
          onToggle={(v) => void set({ contentBlockingEnabled: v })}
        />
        <Toggle
          label="Block additional content types"
          hint="Also block scripts and frames"
          value={s.blockScripts}
          onToggle={(v) => void set({ blockScripts: v })}
        />
        <Toggle
          label="Clear browsing data on exit"
          hint="Delete cookies, site storage, the HTTP cache and HTTP auth when Nexus quits. History, downloads, bookmarks, saved tabs and the password vault are kept."
          value={s.clearOnExit}
          onToggle={(v) => void set({ clearOnExit: v })}
        />
        {/*
          The tunnel itself is configured on the VPN page - proxy endpoint,
          kill switch and split tunnelling in one place. A pair of toggles here
          could only mirror part of that state, so they were removed rather
          than left pretending.
        */}
        <div className="flex items-center justify-between gap-4 py-3">
          <span className="min-w-0">
            <span className="block text-[13px]">Tunnel (VPN)</span>
            <span className="block text-[11px] text-fg-muted">
              Routing, kill switch and split tunnelling live on the VPN page.
            </span>
          </span>
          <button
            className="nx-btn nx-btn-ghost h-8 shrink-0 px-3 text-[12px]"
            onClick={() => void nexus.tabs.navigate({ tabId: "", url: "nexus://vpn" })}
          >
            Open VPN
          </button>
        </div>
      </Card>

      <Card>
        <H2>Browser</H2>
        <UrlSetting
          label="New tab page"
          hint="Where a new tab opens. An http(s) address, or a nexus:// page."
          value={s.newTabUrl}
          placeholder="nexus://newtab"
          onSave={(next) => set({ newTabUrl: next })}
          onReset={() => void set({ newTabUrl: "nexus://newtab" })}
        />
        <UrlSetting
          label="Homepage"
          hint="Opened at startup when there is nothing to restore, and when a window is reopened after the last one closed."
          value={s.homepage}
          placeholder="nexus://newtab"
          onSave={(next) => set({ homepage: next })}
          onReset={() => void set({ homepage: "nexus://newtab" })}
        />
        <SearchEnginePicker value={s.searchEngine} onPick={(id) => void set({ searchEngine: id })} />
        <label className="flex items-center justify-between gap-4 border-b border-border/40 py-3">
          <span className="text-[13px]">
            Setup assistant
            <span className="block text-[11px] text-fg-muted">
              Re-run first-run setup at any time.
            </span>
          </span>
          <button
            className="nx-btn nx-btn-ghost h-9 shrink-0 px-3 text-[12px]"
            onClick={() => void nexus.tabs.navigate({ tabId: "", url: "nexus://welcome" })}
          >
            Run setup
          </button>
        </label>
        <label className="flex items-center justify-between gap-4 border-b border-border/40 py-3">
          <span className="min-w-0">
            <span className="block text-[13px]">Download folder</span>
            <span className="block truncate text-[11px] text-fg-muted">
              {s.downloadDir ?? "System downloads folder"}
            </span>
          </span>
          <span className="flex shrink-0 gap-2">
            <button
              className="nx-btn nx-btn-ghost h-8 px-3 text-[12px]"
              onClick={() => {
                void nexus.downloads
                  .chooseDir()
                  .then((picked) =>
                    picked.path ? set({ downloadDir: picked.path }) : undefined,
                  )
                  .catch(() => {});
              }}
            >
              Choose…
            </button>
            {s.downloadDir && (
              <button
                className="nx-btn nx-btn-ghost h-8 px-3 text-[12px]"
                onClick={() => void set({ downloadDir: null })}
              >
                Reset
              </button>
            )}
          </span>
        </label>
        <Toggle
          label="Ask where to save downloads"
          hint="Show the save dialog for every download instead of saving straight to the folder above"
          value={s.askWhereToSave}
          onToggle={(v) => void set({ askWhereToSave: v })}
        />
        <Toggle
          label="Show spellcheck"
          value={s.spellcheck}
          onToggle={(v) => void set({ spellcheck: v })}
        />
      </Card>

      <Card>
        <H2>Data</H2>
        <button
          className="nx-btn px-4 py-2 text-[13px]"
          style={{
            background: "rgb(var(--nx-danger) / 0.12)",
            border: "1px solid rgb(var(--nx-danger) / 0.4)",
            color: "rgb(var(--nx-danger))",
          }}
          onClick={async () => {
            const ok = await nexus.dialogs.confirm({
              title: "Clear browsing data",
              message: "History, downloads, cookies and cache will be erased.",
            });
            if (ok) {
              await nexus.data.clear({
                history: true,
                downloads: true,
                cookies: true,
                cache: true,
              });
            }
          }}
        >
          Clear browsing data
        </button>
      </Card>

      <Card>
        <H2>About</H2>
        <p className="text-[13px] text-fg-muted">
          Nexus {nexus.env.appVersion} · {nexus.env.platform} ·{" "}
          {nexus.env.isDev ? "development" : "production"}
        </p>
      </Card>
    </Page>
  );
}

/* ------------------------------- tree ------------------------------- */

type Node = { item: Bookmark; depth: number };

function buildTree(items: Bookmark[]): Node[] {
  const byParent = new Map<string | null, Bookmark[]>();
  for (const b of items) {
    const list = byParent.get(b.parentId) ?? [];
    list.push(b);
    byParent.set(b.parentId, list);
  }
  for (const list of byParent.values()) {
    list.sort((a, b) => a.orderIndex - b.orderIndex);
  }
  const out: Node[] = [];
  const walk = (parent: string | null, depth: number): void => {
    for (const item of byParent.get(parent) ?? []) {
      out.push({ item, depth });
      if (item.folder) walk(item.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/* ------------------------------ router ------------------------------ */

function InternalApp() {
  const page = internalPage(window.location.href);

  /*
   * Every internal page is served from the same index.html, so the document
   * title is whatever that file says - "Nexus" - for all of them. Setting it
   * per page is what makes the window title and the tab strip say which page
   * you are actually on.
   *
   * The main process also derives internal tab titles from the host as a
   * backstop; this is the belt to that braces, so the title is right even if
   * the document one is ignored.
   */
  useEffect(() => {
    document.title = (page ? INTERNAL_PAGE_TITLES[page] : undefined) ?? "Nexus";
  }, [page]);

  // Internal pages have no tab id of their own; navigate resolves to the
  // active tab, which is how a link between internal pages moves.
  const go = (url: string): void => {
    void nexus.tabs.navigate({ tabId: "", url });
  };
  switch (page) {
    case "shield":
      return <Shield />;
    case "history":
      return <HistoryPage />;
    case "bookmarks":
      return <BookmarksPage />;
    case "downloads":
      return <DownloadsPage />;
    case "themes":
      return <ThemesPage />;
    case "addons":
      return <AddonsPage />;
    case "workspaces":
      return <SpacesPage />;
    case "ai":
      return <AiPage />;
    case "passwords":
      return <PasswordsPage />;
    case "security":
      return <SecurityPage />;
    case "data":
      return <DataPage />;
    case "dashboard":
      return <DashboardPage />;
    case "documents":
      return <DocumentListPage kind="documents" />;
    case "presentations":
      return <DocumentListPage kind="presentations" />;
    case "forms":
      return <DocumentListPage kind="forms" />;
    case "recent":
      return <DocumentListPage kind="recent" />;
    case "templates":
      return <TemplatesPage />;
    case "doc":
    case "presentation":
    case "form": {
      // Extract the document id from the URL: nexus://doc/abc123 -> "abc123"
      const match = window.location.pathname.match(/\/(.+)/);
      const docId = match?.[1] ?? undefined;
      if (page === "doc") return <DocsPage docId={docId} />;
      if (page === "presentation") return <PresentationPage docId={docId} />;
      return <FormsPage docId={docId} />;
    }
    case "profiles":
      return <ProfilesPage />;
    case "welcome":
      return <WelcomePage />;
    case "vpn":
    case "proton":
      return <VpnPage onNavigate={go} />;
    case "settings":
      return <SettingsPage />;
    case "urls":
      return <UrlsPage />;
    case "brand":
      return <BrandPage />;
    case "tasks":
      return <TasksPage />;
    case "version":
      return <VersionPage />;
    case "gpu":
      return <GpuPage />;
    case "net":
      return <NetPage />;
    default:
      return <NexusGrid />;
  }
}

void (async () => {
  /*
    Pause the ambient animation when the page is hidden.

    An internal page in a background tab is still a live renderer process,
    and the drifting backdrop was animating at full rate behind it. Setting
    `nx-idle` on the document element lets the stylesheet stop it.
  */
  const markVisibility = (): void => {
    document.documentElement.classList.toggle("nx-idle", document.hidden);
  };
  markVisibility();
  document.addEventListener("visibilitychange", markVisibility);

  try {
    await initTheme();
  } catch {
    /* fall back to CSS defaults */
  }
  const el = document.getElementById("root");
  if (!el) throw new Error("#root missing");
  createRoot(el).render(
    <React.StrictMode>
      <InternalApp />
    </React.StrictMode>,
  );
})();
