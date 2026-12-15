import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import type {
  Bookmark,
  CookieOrigin,
  HistoryEntry,
  StoreApp,
  Workspace,
} from "@nexus/shared/types/browser";
import { nexus, hostIcon, hostOf, prettyUrl } from "../lib/api";
import { WindowPanel } from "./WindowPanel";
import { AccountsPanel } from "./AccountsPanel";
import {
  IconBag,
  IconChevronDown,
  IconChevronRight,
  IconChevronUp,
  IconClose,
  IconCompass,
  IconGauge,
  IconPanelCollapse,
  IconPlus,
  IconShield,
  IconSparkle,
} from "./icons";

/**
 * The Nexus rail.
 *
 * Two fixed rails flank the chrome:
 *   - LEFT  (this component's `NexusRail`): a narrow icon strip that expands
 *           into a panel of hub surfaces - pinned links, the gaming hub, the
 *           Store, memory control, cookies and Google account.
 *   - RIGHT (`WorkspaceRail`): workspaces only.
 *
 * Panels are lazy: a panel's data is only fetched when it is first opened, so
 * opening the rail costs nothing.
 */

/**
 * Five destinations, not nine.
 *
 * Every surface this app has fits under one of five verbs - go somewhere,
 * get something, guard the session, control the machine, ask. Splitting
 * privacy across "Cookies" and "Security" and play across "Gaming" and
 * "Store" made the rail longer than the content it was protecting.
 */
export type PanelId =
  | "go"
  | "get"
  | "guard"
  | "system"
  | "ask";

const PANELS: Array<{ id: PanelId; icon: ReactNode; label: string }> = [
  { id: "go", icon: <IconCompass />, label: "Go" },
  { id: "get", icon: <IconBag />, label: "Get" },
  { id: "guard", icon: <IconShield />, label: "Guard" },
  { id: "system", icon: <IconGauge />, label: "System" },
  { id: "ask", icon: <IconSparkle />, label: "Ask" },
];

/** Sub-sections inside a panel. */
export type SubId =
  | "pinned"
  | "gaming"
  | "groups"
  | "store"
  | "bookmarks"
  | "cookies"
  | "security"
  | "account"
  | "memory"
  | "ai"
  | "windows"
  | "accounts";

const SUBS: Record<PanelId, Array<{ id: SubId; label: string }>> = {
  go: [
    { id: "pinned", label: "Pinned" },
    { id: "bookmarks", label: "Bookmarks" },
    { id: "gaming", label: "Gaming" },
    { id: "groups", label: "Groups" },
  ],
  get: [{ id: "store", label: "Store" }],
  guard: [
    { id: "security", label: "Security" },
    { id: "cookies", label: "Cookies" },
    { id: "account", label: "Google" },
    { id: "accounts", label: "Accounts" },
  ],
  system: [
    { id: "memory", label: "Memory" },
    { id: "windows", label: "Windows" },
  ],
  ask: [{ id: "ai", label: "Assistant" }],
};

/* ------------------------------ shell ------------------------------ */

function PanelShell({
  title,
  subtitle,
  onClose,
  subs,
  sub,
  onSub,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  subs?: Array<{ id: SubId; label: string }>;
  sub?: SubId;
  onSub?: (id: SubId) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="nx-nodrag relative flex h-full w-[244px] shrink-0 flex-col border-r border-border bg-surface/85 backdrop-blur-xl">
      <span className="nx-rail-trace" aria-hidden />
      <header className="flex items-start gap-1.5 border-b border-border px-3 py-2">
        <div className="min-w-0 flex-1">
          <h2 className="nx-gradient-text truncate text-[11px] font-bold uppercase tracking-[0.2em]">
            {title}
          </h2>
          {subtitle && (
            <p className="mt-0.5 truncate text-[10px] text-fg-muted">{subtitle}</p>
          )}
        </div>
        <button
          onClick={onClose}
          className="nx-btn nx-btn-ghost h-5 w-5 shrink-0 text-[11px]"
          aria-label="Close panel"
        >
          ‹
        </button>
      </header>

      {/* Sub-section switcher. Tabs rather than headings, so the panel
          switches in place instead of scrolling past every section. */}
      {subs && subs.length > 1 && (
        <nav className="flex gap-0.5 border-b border-border px-2 py-1.5">
          {subs.map((s) => (
            <button
              key={s.id}
              onClick={() => onSub?.(s.id)}
              className="nx-btn flex-1 px-1 py-1 text-[10px]"
              style={{
                background: sub === s.id ? "rgb(var(--nx-accent) / 0.14)" : "transparent",
                color:
                  sub === s.id ? "rgb(var(--nx-accent))" : "rgb(var(--nx-fg-muted))",
              }}
            >
              {s.label}
            </button>
          ))}
        </nav>
      )}

      <div className="nx-scrollbar-y flex-1 px-2.5 py-2.5">{children}</div>
    </div>
  );
}

function Row({
  icon,
  title,
  detail,
  onClick,
  trailing,
}: {
  icon: string;
  title: string;
  detail?: string;
  onClick?: () => void;
  trailing?: React.ReactNode;
}) {
  const body = (
    <>
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-surface-2 text-[12px] font-bold text-accent">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px]">{title}</span>
        {detail && (
          <span className="block truncate text-[10.5px] text-fg-muted">{detail}</span>
        )}
      </span>
    </>
  );

  return (
    <div className="group flex items-center gap-2.5 rounded-lg px-1.5 py-1.5 transition-colors hover:bg-surface-2">
      {onClick ? (
        <button onClick={onClick} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
          {body}
        </button>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-2.5">{body}</span>
      )}
      {trailing}
    </div>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => (
  <p className="px-1 py-6 text-center text-[12px] leading-relaxed text-fg-muted">
    {children}
  </p>
);

/* ------------------------------ rail ------------------------------ */

export function NexusRail({
  panel,
  sub,
  onPanel,
  onSub,
  onClose,
  onNavigate,
}: {
  panel: PanelId | null;
  sub: SubId | null;
  onPanel: (p: PanelId | null) => void;
  onSub: (s: SubId) => void;
  onClose: () => void;
  onNavigate: (url: string) => void;
}) {
  // Default to the first sub-section of whichever panel opened, so a panel is
  // never empty. Guarded because the collapsed rail renders with `panel` null
  // and `subs[0]` does not exist there.
  const subs = panel ? SUBS[panel] : [];
  const activeSub: SubId =
    sub && subs.some((s) => s.id === sub) ? sub : (subs[0]?.id ?? "pinned");

  return (
    <>
      <nav
        className="nx-nodrag relative flex h-full w-[42px] shrink-0 flex-col items-center gap-px border-r border-border bg-surface/70 py-1.5 backdrop-blur-xl"
        aria-label="Nexus hub"
      >
        <span className="nx-rail-trace" aria-hidden />
        {/* Connector pads on the rail edge, as in the reference. */}
        <span className="nx-rail-nodes top-6" aria-hidden />
        <span className="nx-rail-nodes bottom-8" aria-hidden />

        {PANELS.map((p) => {
          const active = panel === p.id;
          return (
            <button
              key={p.id}
              onClick={() => onPanel(active ? null : p.id)}
              aria-label={p.label}
              aria-pressed={active}
              title={p.label}
              className="nx-btn nx-icon-btn h-7 w-7 transition-colors"
              style={{
                background: active ? "rgb(var(--nx-accent) / 0.16)" : "transparent",
                color: active ? "rgb(var(--nx-accent))" : "rgb(var(--nx-fg-muted))",
                boxShadow: active ? "0 0 12px rgb(var(--nx-accent) / 0.28)" : undefined,
              }}
            >
              {p.icon}
            </button>
          );
        })}

        <div className="mt-auto flex flex-col items-center gap-1">
          <button
            onClick={onClose}
            className="nx-btn nx-btn-ghost nx-icon-btn h-7 w-7"
            aria-label="Collapse the hub"
            title="Collapse (Ctrl+B)"
          >
            <IconPanelCollapse />
          </button>
        </div>
      </nav>

      {panel === "go" && activeSub && (
        <>
          {activeSub === "pinned" && (
            <PinnedPanel
              panel={panel}
              activeSub={activeSub}
              onSub={onSub}
              onClose={() => onPanel(null)}
              onNavigate={onNavigate}
            />
          )}
          {activeSub === "bookmarks" && (
            <BookmarkPanel
              panel={panel}
              activeSub={activeSub}
              onSub={onSub}
              onClose={() => onPanel(null)}
              onNavigate={onNavigate}
            />
          )}
          {activeSub === "groups" && (
            <GroupPanel
              panel={panel}
              activeSub={activeSub}
              onSub={onSub}
              onClose={() => onPanel(null)}
            />
          )}
          {activeSub === "gaming" && (
            <GamingPanel
              panel={panel}
              activeSub={activeSub}
              onSub={onSub}
              onClose={() => onPanel(null)}
              onNavigate={onNavigate}
            />
          )}
        </>
      )}

      {panel === "get" && (
        <StorePanel
          panel={panel}
          activeSub={activeSub}
          onSub={onSub}
          onClose={() => onPanel(null)}
        />
      )}

      {panel === "guard" && activeSub === "security" && (
        <SecurityPanel
          panel={panel}
          activeSub={activeSub}
          onSub={onSub}
          onClose={() => onPanel(null)}
          onNavigate={onNavigate}
        />
      )}
      {panel === "guard" && activeSub === "cookies" && (
        <CookiePanel
          panel={panel}
          activeSub={activeSub}
          onSub={onSub}
          onClose={() => onPanel(null)}
        />
      )}
      {panel === "guard" && activeSub === "accounts" && (
        <AccountsPanel onClose={() => onPanel(null)} />
      )}

      {panel === "guard" && activeSub === "account" && (
        <GooglePanel
          panel={panel}
          activeSub={activeSub}
          onSub={onSub}
          onClose={() => onPanel(null)}
        />
      )}

      {panel === "system" && (
        <>
          {activeSub === "memory" && (
            <MemoryPanel
              panel={panel}
              activeSub={activeSub}
              onSub={onSub}
              onClose={() => onPanel(null)}
            />
          )}
          {activeSub === "windows" && (
            <WindowPanel onClose={() => onPanel(null)} />
          )}
        </>
      )}

      {panel === "ask" && (
        <AiPanel
          panel={panel}
          activeSub={activeSub}
          onSub={onSub}
          onClose={() => onPanel(null)}
          onNavigate={onNavigate}
        />
      )}
    </>
  );
}

/** Props every panel shares for the sub-section switcher. */
type PanelProps = {
  panel: PanelId;
  activeSub: SubId;
  onSub: (s: SubId) => void;
  onClose: () => void;
};

const subProps = (
  panel: PanelId,
  activeSub: SubId,
  onSub: (s: SubId) => void,
): {
  subs: Array<{ id: SubId; label: string }>;
  sub: SubId;
  onSub: (s: SubId) => void;
} => ({ subs: SUBS[panel], sub: activeSub, onSub });

const PANEL_TITLE: Record<PanelId, string> = {
  go: "Go",
  get: "Get",
  guard: "Guard",
  system: "System",
  ask: "Ask",
};

/* --------------------------- pinned links --------------------------- */

function PinnedPanel({
  panel,
  activeSub,
  onSub,
  onClose,
  onNavigate,
}: PanelProps & { onNavigate: (url: string) => void }) {
  const [rows, setRows] = useState<
    Array<{ id: string; title: string; url: string; position: number }>
  >([]);
  const [draft, setDraft] = useState({ title: "", url: "" });

  const load = useCallback(() => {
    void nexus.pinned.list().then(setRows).catch(() => {});
  }, []);
  useEffect(load, [load]);

  const add = async (): Promise<void> => {
    const url = draft.url.trim();
    if (!url) return;
    await nexus.pinned.add({
      title: draft.title.trim() || url,
      url: /^https?:\/\//i.test(url) ? url : `https://${url}`,
    });
    setDraft({ title: "", url: "" });
    load();
  };

  /**
   * Reorder by writing the whole id list back.
   *
   * Buttons rather than drag: the rail is ~280px wide and a drag target that
   * small is unusable, and an explicit pair of arrows is also keyboard- and
   * screen-reader-reachable.
   */
  const move = async (index: number, delta: number): Promise<void> => {
    const next = [...rows];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    const a = next[index]!;
    const b = next[target]!;
    next[index] = b;
    next[target] = a;
    setRows(await nexus.pinned.reorder({ order: next.map((r) => r.id) }));
  };

  return (
    <PanelShell
      title={PANEL_TITLE[panel]}
      onClose={onClose}
      {...subProps(panel, activeSub, onSub)}
    >
      {rows.length === 0 && <Empty>Nothing pinned yet. Add a link below.</Empty>}
      {rows.map((r, i) => (
        <Row
          key={r.id}
          icon={hostIcon(r.url)}
          title={r.title}
          detail={prettyUrl(r.url)}
          onClick={() => onNavigate(r.url)}
          trailing={
            <span className="flex shrink-0 items-center opacity-0 transition-opacity group-hover:opacity-100">
              <button
                onClick={() => void move(i, -1)}
                disabled={i === 0}
                className="nx-btn nx-btn-ghost h-6 w-5 text-[9px] disabled:opacity-25"
                aria-label={`Move ${r.title} up`}
              >
                ▲
              </button>
              <button
                onClick={() => void move(i, 1)}
                disabled={i === rows.length - 1}
                className="nx-btn nx-btn-ghost h-6 w-5 text-[9px] disabled:opacity-25"
                aria-label={`Move ${r.title} down`}
              >
                ▼
              </button>
              <button
                onClick={async () => {
                  await nexus.pinned.remove({ id: r.id });
                  load();
                }}
                className="nx-btn nx-btn-ghost h-6 w-6 text-[11px]"
                aria-label={`Unpin ${r.title}`}
              >
                ✕
              </button>
            </span>
          }
        />
      ))}

      <div className="mt-3 border-t border-border pt-3">
        <input
          value={draft.url}
          onChange={(e) => setDraft({ ...draft, url: e.target.value })}
          onKeyDown={(e) => e.key === "Enter" && void add()}
          placeholder="https://"
          aria-label="Pinned URL"
          className="nx-field mb-2 h-8 w-full px-2 text-[11.5px]"
        />
        <div className="flex gap-2">
          <input
            value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            onKeyDown={(e) => e.key === "Enter" && void add()}
            placeholder="Label"
            aria-label="Pinned label"
            className="nx-field h-8 min-w-0 flex-1 px-2 text-[11.5px]"
          />
          <button
            onClick={() => void add()}
            className="nx-btn nx-btn-primary h-8 shrink-0 px-3 text-[11.5px]"
          >
            Pin
          </button>
        </div>
      </div>
    </PanelShell>
  );
}

/* --------------------------- gaming hub --------------------------- */

/**
 * Curated launchers plus whatever the user has actually visited.
 *
 * Recommendations come from real history rather than a hard-coded list: the
 * most-visited hosts rank first, and only sites the user has actually been to
 * are labelled "For you".
 */
const LAUNCHERS: Array<{ name: string; url: string; tag: string }> = [
  { name: "Twitch", url: "https://www.twitch.tv", tag: "streams" },
  { name: "Steam", url: "https://store.steampowered.com", tag: "library" },
  { name: "YouTube", url: "https://www.youtube.com", tag: "video" },
  { name: "itch.io", url: "https://itch.io", tag: "indie" },
  { name: "Epic Games", url: "https://store.epicgames.com", tag: "store" },
  { name: "GOG", url: "https://www.gog.com", tag: "store" },
  { name: "Speedrun.com", url: "https://www.speedrun.com", tag: "records" },
  { name: "Mod DB", url: "https://www.moddb.com", tag: "mods" },
];

function GamingPanel({
  panel,
  activeSub,
  onSub,
  onClose,
  onNavigate,
}: PanelProps & { onNavigate: (url: string) => void }) {
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  useEffect(() => {
    void nexus.history.search({ query: "", limit: 60 }).then(setHistory).catch(() => {});
  }, []);

  /** Rank hosts by how often the user actually visited them. */
  const frequent = useMemo(() => {
    const byHost = new Map<string, { url: string; title: string; score: number }>();
    for (const h of history) {
      if (h.url.startsWith("nexus://")) continue;
      let host = "";
      try {
        host = new URL(h.url).hostname.replace(/^www\./, "");
      } catch {
        continue;
      }
      if (!host) continue;
      const cur = byHost.get(host) ?? { url: h.url, title: h.title || host, score: 0 };
      cur.score += h.visitCount;
      // Keep the highest-ranking URL as the representative one.
      if (h.visitCount > 1) cur.url = h.url;
      byHost.set(host, cur);
    }
    return [...byHost.entries()]
      .sort((a, b) => b[1].score - a[1].score)
      .slice(0, 8)
      .map(([host, v]) => ({ host, ...v }));
  }, [history]);

  return (
    <PanelShell
      title={PANEL_TITLE[panel]}
      subtitle="Launchers and what you actually play"
      onClose={onClose}
      {...subProps(panel, activeSub, onSub)}
    >
      <SectionLabel>Launchers</SectionLabel>
      {LAUNCHERS.map((l) => (
        <Row
          key={l.url}
          icon={hostIcon(l.url)}
          title={l.name}
          detail={l.tag}
          onClick={() => onNavigate(l.url)}
        />
      ))}

      <SectionLabel>Recommended for you</SectionLabel>
      {frequent.length === 0 ? (
        <Empty>
          Nothing yet. Visit a few sites and Nexus will rank them here based on
          how often you go back.
        </Empty>
      ) : (
        frequent.map((f) => (
          <Row
            key={f.host}
            icon={hostIcon(f.url)}
            title={f.title || f.host}
            detail={f.host}
            onClick={() => onNavigate(f.url)}
          />
        ))
      )}
    </PanelShell>
  );
}

const SectionLabel = ({ children }: { children: React.ReactNode }) => (
  <p className="mb-2 mt-1 text-[10px] font-semibold uppercase tracking-[0.22em] text-accent">
    {children}
  </p>
);

/* ----------------------------- store ----------------------------- */

function StorePanel({ panel, activeSub, onSub, onClose }: PanelProps) {
  const [apps, setApps] = useState<StoreApp[]>([]);
  const [filter, setFilter] = useState<"all" | "game" | "app" | "tool">("all");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    void nexus.store.list().then(setApps).catch(() => {});
  }, []);
  useEffect(load, [load]);

  const visible = filter === "all" ? apps : apps.filter((a) => a.category === filter);

  return (
    <PanelShell
      title={PANEL_TITLE[panel]}
      subtitle="Indie apps and games from small developers"
      onClose={onClose}
      {...subProps(panel, activeSub, onSub)}
    >
      <div className="mb-2 flex gap-0.5">
        {(["all", "game", "app", "tool"] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className="nx-btn flex-1 px-1 py-1 text-[11px] capitalize"
            style={{
              background:
                filter === f ? "rgb(var(--nx-accent) / 0.16)" : "transparent",
              color: filter === f ? "rgb(var(--nx-accent))" : "rgb(var(--nx-fg-muted))",
            }}
          >
            {f}
          </button>
        ))}
      </div>

      {visible.length === 0 && <Empty>The catalogue is empty.</Empty>}

      {visible.map((a) => (
        <div key={a.id} className="mb-2 nx-frame nx-wire-notch px-2.5 py-2">
          <div className="flex items-start gap-2">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-accent/12 text-[13px] font-black text-accent">
              {a.name.charAt(0)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12.5px] font-semibold">{a.name}</p>
              <p className="truncate text-[10.5px] text-fg-muted">
                {a.developer} · v{a.version} · {formatBytes(a.sizeBytes)}
              </p>
            </div>
            {a.installed && (
              <span className="shrink-0 rounded bg-accent/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-accent">
                ✓
              </span>
            )}
          </div>

          <p className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-fg-muted">
            {a.summary}
          </p>

          {/*
            Ratings and install counts are only shown when they are real. A
            listing with genuine numbers says so; one without shows where it
            actually points, which is the useful fact. Printing "★ 0.0" and
            "0 installs" would be accurate and useless, and would look like a
            broken counter.
          */}
          {a.rating > 0 || a.downloads > 0 ? (
            <div className="mt-1.5 flex items-center gap-2 text-[10px] text-fg-muted">
              {a.rating > 0 && <span className="text-warning">★ {a.rating.toFixed(1)}</span>}
              {a.downloads > 0 && <span>{formatCount(a.downloads)} installs</span>}
            </div>
          ) : (
            <div className="mt-1.5 truncate text-[10px] text-fg-muted">
              {hostOf(a.url)}
            </div>
          )}

          {/*
            The shipped catalogue is placeholder data. Saying so here matters:
            the listing looks otherwise indistinguishable from real software,
            and the stars and install counts are the exact detail that sells it
            as real.
          */}
          {a.placeholder && (
            <p
              className="mt-1.5 rounded border px-2 py-1 text-[10.5px] leading-snug"
              style={{
                borderColor: "rgb(var(--nx-warning) / 0.4)",
                color: "rgb(var(--nx-warning))",
              }}
            >
              Sample listing — this app is not real and cannot be downloaded.
              The developer, ratings and install counts above are placeholders
              that ship with Nexus.
            </p>
          )}

          <div className="mt-2 flex gap-1.5">
            {a.installed ? (
              <>
                <button
                  onClick={async () => {
                    setBusy(a.id);
                    await nexus.store.launch({ id: a.id }).catch(() => {});
                    setBusy(null);
                  }}
                  className="nx-btn nx-btn-primary flex-1 px-2 py-1.5 text-[11px]"
                >
                  {busy === a.id ? "…" : "Launch"}
                </button>
                <button
                  onClick={async () => {
                    await nexus.store.uninstall({ id: a.id });
                    load();
                  }}
                  className="nx-btn nx-btn-ghost px-2 py-1.5 text-[11px]"
                >
                  Remove
                </button>
              </>
            ) : (
              <button
                onClick={async () => {
                  setBusy(a.id);
                  await nexus.store.install({ id: a.id });
                  setBusy(null);
                  load();
                }}
                disabled={busy === a.id}
                className="nx-btn nx-btn-primary w-full px-2 py-1.5 text-[11px]"
              >
                {busy === a.id ? "Installing…" : "Get"}
              </button>
            )}
          </div>
        </div>
      ))}
    </PanelShell>
  );
}

function formatBytes(n: number): string {
  if (n <= 0) return "—";
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

function formatCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/* ----------------------------- memory ----------------------------- */

function MemoryPanel({ panel, activeSub, onSub, onClose }: PanelProps) {
  const [stats, setStats] = useState<{
    totalPrivateBytes: number;
    totalSharedBytes: number;
    processCount: number;
    rendererCount: number;
    openTabs: number;
    warmRenderers: number;
    ramCap: number;
    ecoMode: boolean;
    systemTotalBytes: number;
    systemFreeBytes: number;
  } | null>(null);

  useEffect(() => {
    let alive = true;
    const tick = (): void => {
      void nexus.system
        .memory()
        .then((s) => alive && setStats(s))
        .catch(() => {});
    };
    tick();

    /*
      Poll slowly, and not at all while the window is hidden.

      This widget used to ask the main process for the app's process metrics
      every two seconds, forever, whether or not anyone was looking at it.
      Each call walks every process the browser owns. On a machine with a
      dozen tabs that is a dozen metric queries every two seconds for a
      number nobody was reading.
    */
    const t = window.setInterval(() => {
      if (document.hidden) return;
      tick();
    }, 5000);

    const onVisible = (): void => {
      if (!document.hidden) tick();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      alive = false;
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const used = stats ? stats.totalSharedBytes : 0;
  const pct = stats && stats.systemTotalBytes > 0
    ? Math.min(100, Math.round((used / stats.systemTotalBytes) * 100))
    : 0;

  const setCap = async (ramCap: number): Promise<void> => {
    setStats((s) => (s ? { ...s, ramCap } : s));
    await nexus.settings.update({ patch: { ramCap } });
  };

  return (
    <PanelShell title={PANEL_TITLE[panel]} subtitle="Live process telemetry" onClose={onClose} {...subProps(panel, activeSub, onSub)}>
      <div className="mb-3 nx-frame nx-wire-notch px-3 py-2.5">
        <div className="mb-1.5 flex items-baseline justify-between">
          <span className="text-[11px] text-fg-muted">Working set</span>
          <span className="text-[13px] font-bold tabular-nums text-accent">
            {formatBytes(used)}
          </span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-bg">
          <div
            className="h-full rounded-full"
            style={{
              width: `${pct}%`,
              background:
                "linear-gradient(90deg, rgb(var(--nx-accent)), rgb(var(--nx-accent-2)))",
              boxShadow: "0 0 10px rgb(var(--nx-accent) / 0.6)",
            }}
          />
        </div>
        <p className="mt-1 text-[10px] text-fg-muted">
          {pct}% of {formatBytes(stats?.systemTotalBytes ?? 0)} system RAM
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Metric label="Processes" value={stats?.processCount ?? 0} />
        <Metric label="Renderers" value={stats?.rendererCount ?? 0} />
        <Metric label="Open tabs" value={stats?.openTabs ?? 0} />
        <Metric label="Warm" value={stats?.warmRenderers ?? 0} />
      </div>

      <SectionLabel>Warm renderer cap</SectionLabel>
      <div className="mb-1 flex items-center gap-2">
        <input
          type="range"
          min={1}
          max={20}
          value={stats?.ramCap ?? 5}
          onChange={(e) => void setCap(Number(e.target.value))}
          aria-label="Warm renderer cap"
          className="flex-1 accent-[rgb(var(--nx-accent))]"
        />
        <span className="w-5 text-right text-[13px] font-bold tabular-nums text-accent">
          {stats?.ramCap ?? 5}
        </span>
      </div>
      <p className="mb-3 text-[10.5px] leading-snug text-fg-muted">
        Beyond this many live renderers, background tabs are parked and rebuilt
        on demand.
      </p>

      <label className="flex cursor-pointer items-center justify-between nx-frame nx-wire-notch px-3 py-2.5">
        <span>
          <span className="block text-[12.5px]">Eco Mode</span>
          <span className="block text-[10.5px] text-fg-muted">
            Park background tabs more aggressively
          </span>
        </span>
        <input
          type="checkbox"
          checked={stats?.ecoMode ?? false}
          onChange={async (e) => {
            const ecoMode = e.target.checked;
            setStats((s) => (s ? { ...s, ecoMode } : s));
            await nexus.settings.update({ patch: { ecoMode } });
          }}
          className="h-4 w-4 accent-[rgb(var(--nx-accent))]"
          aria-label="Eco Mode"
        />
      </label>
    </PanelShell>
  );
}

const Metric = ({ label, value }: { label: string; value: number }) => (
  <div className="nx-frame nx-wire-notch px-2.5 py-2">
    <p className="text-[15px] font-bold tabular-nums text-accent">{value}</p>
    <p className="text-[9.5px] uppercase tracking-wider text-fg-muted">{label}</p>
  </div>
);

/* ----------------------------- cookies ----------------------------- */

function CookiePanel({ panel, activeSub, onSub, onClose }: PanelProps) {
  const [rows, setRows] = useState<CookieOrigin[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    void nexus.cookies.origins().then(setRows).catch(() => {});
  }, []);
  useEffect(load, [load]);

  return (
    <PanelShell
      title={PANEL_TITLE[panel]}
      {...subProps(panel, activeSub, onSub)}
      subtitle={`${rows.reduce((a, r) => a + r.cookieCount, 0)} cookies across ${rows.length} sites`}
      onClose={onClose}
    >
      <button
        onClick={async () => {
          setBusy(true);
          const ok = await nexus.dialogs.confirm({
            title: "Clear all site data",
            message: "Cookies, local storage and service workers will be removed.",
          });
          if (ok) setRows(await nexus.cookies.clearAll());
          else load();
          setBusy(false);
        }}
        disabled={busy || rows.length === 0}
        className="nx-btn mb-3 w-full px-3 py-2 text-[12px]"
        style={{
          background: "rgb(var(--nx-danger) / 0.12)",
          border: "1px solid rgb(var(--nx-danger) / 0.4)",
          color: "rgb(var(--nx-danger))",
          opacity: rows.length === 0 ? 0.5 : 1,
        }}
      >
        Clear all site data
      </button>

      {rows.length === 0 && <Empty>No cookies stored yet.</Empty>}

      {rows.map((r) => (
        <div key={r.origin} className="flex items-center gap-2 py-1.5">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-surface-2 text-[11px] font-bold text-accent">
            {hostIcon(`https://${r.origin}`)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12px]">{r.origin}</span>
            <span className="block text-[10px] text-fg-muted">
              {r.cookieCount} cookie{r.cookieCount === 1 ? "" : "s"}
              {r.hasPersistent ? " · persistent" : ""}
            </span>
          </span>
          <button
            onClick={async () => setRows(await nexus.cookies.clearOrigin({ origin: r.origin }))}
            className="nx-btn nx-btn-ghost h-6 shrink-0 px-2 text-[10.5px]"
          >
            Clear
          </button>
        </div>
      ))}
    </PanelShell>
  );
}

/* ----------------------------- security ----------------------------- */

function SecurityPanel({ panel, activeSub, onSub, onClose, onNavigate }: PanelProps & { onNavigate: (url: string) => void }) {
  const [posture, setPosture] = useState<Awaited<
    ReturnType<typeof nexus.security.posture>
  > | null>(null);

  useEffect(() => {
    let alive = true;
    void nexus.security
      .posture()
      .then((p) => alive && setPosture(p))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const set = async (patch: Parameters<typeof nexus.settings.update>[0]["patch"]) => {
    await nexus.settings.update({ patch });
    setPosture(await nexus.security.posture().catch(() => null));
  };

  const worst = (posture?.findings ?? []).reduce<"info" | "warn" | "critical">(
    (acc, f) => (f.severity === "critical" ? "critical" : acc === "critical" ? acc : f.severity),
    "info",
  );

  return (
    <PanelShell title={PANEL_TITLE[panel]} subtitle="Enforced on the session" onClose={onClose} {...subProps(panel, activeSub, onSub)}>
      {posture && (
        <>
          <div
            className="mb-3 flex items-center gap-2 rounded-lg border px-3 py-2"
            style={{
              borderColor:
                worst === "critical"
                  ? "rgb(var(--nx-danger) / 0.4)"
                  : worst === "warn"
                    ? "rgb(var(--nx-warning) / 0.35)"
                    : "rgb(var(--nx-accent) / 0.3)",
            }}
          >
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{
                background:
                  worst === "critical"
                    ? "rgb(var(--nx-danger))"
                    : worst === "warn"
                      ? "rgb(var(--nx-warning))"
                      : "rgb(var(--nx-accent))",
              }}
            />
            <span className="text-[11.5px] font-semibold">
              {worst === "critical"
                ? "Action needed"
                : worst === "warn"
                  ? "Some protections off"
                  : "All protections on"}
            </span>
          </div>

          <SectionLabel>Findings</SectionLabel>
          {posture.findings.map((f) => (
            <div key={f.id} className="flex items-start gap-2 py-1">
              <span
                className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                style={{
                  background:
                    f.severity === "critical"
                      ? "rgb(var(--nx-danger))"
                      : f.severity === "warn"
                        ? "rgb(var(--nx-warning))"
                        : "rgb(var(--nx-accent))",
                }}
              />
              <p className="text-[11px] leading-snug text-fg-muted">{f.message}</p>
            </div>
          ))}
        </>
      )}

      <SectionLabel>Vault</SectionLabel>
      <div className="mb-3 nx-frame nx-wire-notch px-2.5 py-2">
        <p className="text-[11px] text-fg-muted">
          Key held by{" "}
          <span className="font-semibold text-accent">
            {posture?.vaultBackend === "safeStorage" ? "OS keychain" : "derived fallback"}
          </span>
        </p>
        <p className="mt-0.5 text-[11px] text-fg-muted">
          {posture?.encryptedSecrets ?? 0} record
          {posture?.encryptedSecrets === 1 ? "" : "s"} sealed with AES-256-GCM
        </p>
      </div>

      <SectionLabel>Transport</SectionLabel>
      <RailToggle
        label="HTTPS upgrade"
        value={posture?.httpsUpgrade ?? true}
        onToggle={(v) => void set({ httpsUpgrade: v })}
      />
      <RailToggle
        label="Block mixed content"
        value={posture?.blockMixedContent ?? true}
        onToggle={(v) => void set({ blockMixedContent: v })}
      />
      <RailToggle
        label="Restrict WebRTC"
        value={posture?.blockWebRTC ?? true}
        onToggle={(v) => void set({ blockWebRTC: v })}
      />
      <RailToggle
        label="Do Not Track"
        value={posture?.sendDoNotTrack ?? true}
        onToggle={(v) => void set({ sendDoNotTrack: v })}
      />

      <button
        onClick={() => onNavigate("nexus://security")}
        className="nx-btn nx-btn-primary mt-3 w-full px-3 py-2 text-[12px]"
      >
        Open full security settings
      </button>
    </PanelShell>
  );
}

const RailToggle = ({
  label,
  value,
  onToggle,
}: {
  label: string;
  value: boolean;
  onToggle: (v: boolean) => void;
}) => (
  <label className="flex cursor-pointer items-center justify-between border-b border-border/40 py-2">
    <span className="text-[12px]">{label}</span>
    <input
      type="checkbox"
      checked={value}
      onChange={(e) => onToggle(e.target.checked)}
      className="h-3.5 w-3.5 accent-[rgb(var(--nx-accent))]"
      aria-label={label}
    />
  </label>
);

/* ----------------------------- google ----------------------------- */

function GooglePanel({ panel, activeSub, onSub, onClose }: PanelProps) {
  const [acc, setAcc] = useState<{ signedIn: boolean; email: string | null; name: string | null }>({
    signedIn: false,
    email: null,
    name: null,
  });
  const [cfg, setCfg] = useState<{ clientId: string | null; source: string }>({
    clientId: null,
    source: "unset",
  });
  const [draft, setDraft] = useState("");
  const [secretDraft, setSecretDraft] = useState("");
  const [hasSecret, setHasSecret] = useState(false);
  const [redirect, setRedirect] = useState<{ redirectUri: string; where: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  /** The request the last failed sign-in sent, shown for comparison. */
  const [attempt, setAttempt] = useState<string | null>(null);

  const load = (): void => {
    void nexus.google.status().then(setAcc).catch(() => {});
    void nexus.google
      .clientId()
      .then((c) => {
        setCfg({ clientId: c.clientId, source: c.source });
        setDraft(c.clientId ?? "");
      })
      .catch(() => {});
    void nexus.google
      .hasClientSecret()
      .then((r) => setHasSecret(r.configured))
      .catch(() => {});
    void nexus.google.redirectUri().then(setRedirect).catch(() => {});
  };
  useEffect(load, []);

  const save = async (): Promise<void> => {
    setBusy(true);
    setNote("");
    try {
      await nexus.google.setClientId({ clientId: draft });
      load();
      setNote("Saved.");
    } catch (err) {
      setNote(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  /**
   * Save the client secret.
   *
   * Only ever sent ONCE, in each direction: the value goes up, and the app
   * only ever says whether one is configured. It is a secret and the UI has no
   * reason to hold it after the exchange.
   */
  const saveSecret = async (): Promise<void> => {
    setBusy(true);
    setNote("");
    try {
      await nexus.google.setClientSecret({ clientSecret: secretDraft });
      setSecretDraft("");
      load();
      setNote("Client secret saved.");
    } catch (err) {
      setNote(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <PanelShell title={PANEL_TITLE[panel]} subtitle="Google sign-in and sync" onClose={onClose} {...subProps(panel, activeSub, onSub)}>
      {acc.signedIn ? (
        <div className="nx-frame nx-wire-notch nx-wire-corners border-accent/30 p-2.5">
          <p className="text-[12.5px] font-semibold">{acc.name ?? "Signed in"}</p>
          <p className="truncate text-[11px] text-fg-muted">{acc.email}</p>
          <button
            onClick={async () => setAcc(await nexus.google.signOut())}
            className="nx-btn nx-btn-ghost mt-2 w-full px-3 py-1.5 text-[11.5px]"
          >
            Sign out
          </button>
        </div>
      ) : (
        <>
          {/*
            The client id is editable here rather than only via a launch-time
            environment variable. It previously had to be set in the
            environment before launch and could never be entered or read back,
            so a correctly configured id was still unreachable from the app.
          */}
          <div className="nx-frame p-2.5">
            <p className="text-[12px] font-semibold">OAuth client id</p>
            <p className="mt-0.5 text-[11px] leading-snug text-fg-muted">
              Google Cloud → APIs &amp; Services → Credentials → OAuth 2.0 Client
              ID. Paste it here; no restart needed.
            </p>
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="1234567890-abc…apps.googleusercontent.com"
              aria-label="Google OAuth client id"
              spellCheck={false}
              className="nx-field mt-2 h-8 w-full px-2 font-mono text-[11px]"
            />
            <div className="mt-2 flex items-center gap-2">
              <button
                disabled={busy || !draft.trim()}
                onClick={() => void save()}
                className="nx-btn nx-btn-primary px-3 py-1.5 text-[11.5px] disabled:opacity-50"
              >
                Save
              </button>
              {cfg.clientId && (
                <button
                  disabled={busy}
                  onClick={() => void (async () => { setDraft(""); await save(); })()}
                  className="nx-btn nx-btn-ghost px-3 py-1.5 text-[11.5px]"
                >
                  Clear
                </button>
              )}
              <span className="text-[10.5px] text-fg-muted">
                {cfg.source === "env"
                  ? "Currently from NEXUS_GOOGLE_CLIENT_ID, which overrides this field."
                  : cfg.source === "settings"
                    ? "Saved in this profile."
                    : "Not set."}
              </span>
            </div>
            {note && (
              <p className="mt-2 text-[11px] text-fg-muted" role="status">
                {note}
              </p>
            )}
          </div>

          {/*
            The client secret, for a DESKTOP app client.

            A desktop client comes with a secret and Google's token endpoint
            refuses the exchange without it. A web client has none, and PKCE
            covers that case - so this field is optional and is only shown
            when one is likely to be needed.
          */}
          {cfg.clientId && (
            <div className="nx-frame mt-2 p-2.5">
              <p className="text-[12px] font-semibold">Client secret</p>
              <p className="mt-0.5 text-[11px] leading-snug text-fg-muted">
                Only for a client of type “Desktop app”. Stored encrypted, and
                never shown again once saved.
              </p>
              {hasSecret ? (
                <p className="mt-2 text-[11px] text-accent">
                  ✓ A client secret is saved
                </p>
              ) : (
                <>
                  <input
                    type="password"
                    value={secretDraft}
                    onChange={(e) => setSecretDraft(e.target.value)}
                    placeholder="GOCSPX-…"
                    aria-label="Google OAuth client secret"
                    spellCheck={false}
                    className="nx-field mt-2 h-8 w-full px-2 font-mono text-[11px]"
                  />
                  <button
                    disabled={busy || !secretDraft.trim()}
                    onClick={() => void saveSecret()}
                    className="nx-btn nx-btn-primary mt-2 px-3 py-1.5 text-[11.5px] disabled:opacity-50"
                  >
                    Save secret
                  </button>
                </>
              )}
            </div>
          )}

          {/*
            The redirect URI, published so it can be copied.

            Google only sends the code to a URI registered EXACTLY, port
            included, and a mismatch produces a bare "redirect_uri_mismatch"
            with nothing to act on. Spelling it out here is the difference
            between a working setup and a dead end.
          */}
          {redirect && (
            <div className="nx-frame mt-2 p-2.5">
              <p className="text-[12px] font-semibold">Redirect URI</p>
              <p className="mt-0.5 text-[11px] leading-snug text-fg-muted">
                Add this to your client’s Authorized redirect URIs, exactly as
                shown.
              </p>
              <code className="mt-2 block break-all font-mono text-[10.5px] text-accent">
                {redirect.redirectUri}
              </code>
              <a
                href="https://console.cloud.google.com/apis/credentials"
                target="_blank"
                rel="noreferrer noopener"
                className="nx-btn nx-btn-ghost mt-2 block px-3 py-1.5 text-[11.5px]"
              >
                Open Google Cloud Console
              </a>
            </div>
          )}

          <button
            disabled={busy || !cfg.clientId}
            onClick={() => {
              setBusy(true);
              setNote("");
              setAttempt(null);
              void nexus.google
                .beginSignIn()
                .then(() => {
                  setNote("Signed in.");
                  load();
                })
                .catch(async (err: unknown) => {
                  setNote(String(err instanceof Error ? err.message : err));
                  /*
                   * Show what was actually sent.
                   *
                   * Google's errors are terse - "invalid_client",
                   * "redirect_uri_mismatch" - and mean nothing without the
                   * request to compare them against. The most common cause is a
                   * redirect URI that is not registered EXACTLY, and the fix is
                   * visible in the two side by side.
                   */
                  const last = await nexus.google
                    .lastAttempt()
                    .catch(() => null);
                  setAttempt(last?.url ?? null);
                })
                .finally(() => setBusy(false));
            }}
            className="nx-btn nx-btn-primary mt-2 w-full px-3 py-2 text-[12px] disabled:opacity-50"
          >
            {busy ? "Waiting for Google…" : "Sign in with Google"}
          </button>

          {attempt && (
            <div className="nx-frame mt-2 p-2.5">
              <p className="text-[11px] font-semibold text-accent">
                What was sent to Google
              </p>
              <p className="mt-0.5 text-[11px] leading-snug text-fg-muted">
                Compare the redirect URI with the one registered on your client.
                They must match exactly, port included.
              </p>
              <code className="mt-1.5 block break-all font-mono text-[10px] text-fg-muted">
                {attempt}
              </code>
            </div>
          )}

          {!cfg.clientId && (
            <Empty>
              Add an OAuth client id above to enable sign-in. Nexus renders
              Google’s own sign-in page and completes the exchange with PKCE, so
              no secret is needed for a web client.
            </Empty>
          )}
        </>
      )}
    </PanelShell>
  );
}

/* ---------------------------- bookmarks ---------------------------- */

function BookmarkPanel({ panel, activeSub, onSub, onClose, onNavigate }: PanelProps & { onNavigate: (url: string) => void }) {
  const [rows, setRows] = useState<Bookmark[]>([]);
  const load = useCallback(() => {
    void nexus.bookmarks.list().then(setRows).catch(() => {});
  }, []);
  useEffect(load, [load]);

  const tree = useMemo(() => buildTree(rows), [rows]);

  return (
    <PanelShell title={PANEL_TITLE[panel]} onClose={onClose} {...subProps(panel, activeSub, onSub)}>
      {tree.length === 0 && <Empty>No bookmarks yet.</Empty>}
      {tree.map((n) => (
        <div key={n.item.id} style={{ paddingLeft: n.depth * 10 }}>
          {n.item.folder ? (
            <SectionLabel>{n.item.title}</SectionLabel>
          ) : (
            <Row
              icon={hostIcon(n.item.url ?? "")}
              title={n.item.title}
              detail={n.item.url ?? ""}
              onClick={() => n.item.url && onNavigate(n.item.url)}
            />
          )}
        </div>
      ))}
    </PanelShell>
  );
}

/* ------------------------------- ai ------------------------------- */

function AiPanel({ panel, activeSub, onSub, onClose, onNavigate }: PanelProps & { onNavigate: (url: string) => void }) {
  const [providers, setProviders] = useState<
    Array<{ id: string; name: string; type: string; enabled: boolean }>
  >([]);

  useEffect(() => {
    void nexus.ai.providers().then(setProviders).catch(() => {});
  }, []);

  const ready = providers.filter((p) => p.enabled);

  return (
    <PanelShell title={PANEL_TITLE[panel]} subtitle="Runs locally when you use Ollama" onClose={onClose} {...subProps(panel, activeSub, onSub)}>
      <Empty>
        Ask about the page you are on, summarise an article, or draft a reply.
      </Empty>

      <SectionLabel>Providers</SectionLabel>
      {ready.length === 0 && (
        <p className="px-1 pb-2 text-[11px] text-fg-muted">
          No provider enabled. Turn one on in Settings → AI.
        </p>
      )}
      {ready.map((p) => (
        <Row
          key={p.id}
          icon={p.type === "ollama" ? "◍" : "✦"}
          title={p.name}
          detail={p.type === "ollama" ? "runs on this machine" : "cloud"}
          onClick={() => onNavigate("nexus://ai")}
        />
      ))}

      <button
        onClick={() => onNavigate("nexus://ai")}
        className="nx-btn nx-btn-primary mt-3 w-full px-3 py-2 text-[12px]"
      >
        Open assistant
      </button>
    </PanelShell>
  );
}

/* ------------------------------ groups ------------------------------ */

/**
 * Tab groups.
 *
 * Rename and dissolve were the two gaps the feature audit found: a group could
 * be created but never changed afterwards, so a mis-named group could only be
 * fixed by dissolving it and rebuilding.
 */
function GroupPanel({
  panel,
  activeSub,
  onSub,
  onClose,
}: PanelProps) {
  const [groups, setGroups] = useState<
    Array<{ id: string; name: string; color: string; tabIds: string[] }>
  >([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const load = useCallback(() => {
    void nexus.tabs
      .listGroups()
      .then(setGroups)
      .catch(() => {});
  }, []);
  useEffect(load, [load]);

  const commit = async (id: string): Promise<void> => {
    const name = draft.trim();
    setEditing(null);
    if (!name) return;
    await nexus.tabs.renameGroup({ groupId: id, name });
    load();
  };

  return (
    <PanelShell
      title={PANEL_TITLE[panel]}
      subtitle={`${groups.length} group${groups.length === 1 ? "" : "s"}`}
      onClose={onClose}
      {...subProps(panel, activeSub, onSub)}
    >
      {groups.length === 0 && (
        <Empty>
          No groups yet. Create one with Ctrl+G or from the Command Deck.
        </Empty>
      )}

      {groups.map((g) => (
        <div key={g.id} className="nx-frame nx-wire-notch mb-1.5 px-2.5 py-2">
          <div className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-sm"
              style={{ background: g.color, boxShadow: `0 0 8px ${g.color}` }}
            />

            {editing === g.id ? (
              <input
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => void commit(g.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void commit(g.id);
                  if (e.key === "Escape") setEditing(null);
                }}
                aria-label={`Rename ${g.name}`}
                className="nx-field h-6 min-w-0 flex-1 px-1.5 text-[12px]"
              />
            ) : (
              <span className="min-w-0 flex-1 truncate text-[12px] font-medium">
                {g.name}
              </span>
            )}

            <span className="shrink-0 text-[10px] text-fg-muted">
              {g.tabIds.length}
            </span>

            <button
              onClick={() => {
                setEditing(g.id);
                setDraft(g.name);
              }}
              aria-label={`Rename ${g.name}`}
              title="Rename"
              className="nx-btn nx-btn-ghost h-5 w-5 shrink-0 text-[10px]"
            >
              ✎
            </button>

            <button
              onClick={async () => {
                // Dissolving returns members to the strip. Ungroup must never
                // close a tab.
                for (const tabId of g.tabIds) {
                  await nexus.tabs.ungroup({ tabId }).catch(() => {});
                }
                load();
              }}
              aria-label={`Dissolve ${g.name}`}
              title="Dissolve group"
              className="nx-btn nx-btn-ghost h-5 w-5 shrink-0 text-[10px]"
            >
              ⊘
            </button>
          </div>
        </div>
      ))}
    </PanelShell>
  );
}

/* --------------------------- workspaces (right) --------------------------- */

export function WorkspaceRail({
  open,
  profileId,
  onClose,
}: {
  open: boolean;
  profileId: string;
  onClose: () => void;
}) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);

  useEffect(() => {
    void nexus.workspaces
      .list({ profileId })
      .then(setWorkspaces)
      .catch(() => {});
  }, [profileId]);

  const create = async (): Promise<void> => {
    const w = await nexus.workspaces.create({
      profileId,
      name: `Space ${workspaces.length + 1}`,
    });
    setWorkspaces(await nexus.workspaces.list({ profileId }));
    await nexus.workspaces.switch({ workspaceId: w.id });
  };

  /** Reorder by writing the whole id list back in the new order. */
  const move = async (index: number, delta: number): Promise<void> => {
    const next = [...workspaces];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target]!, next[index]!];
    setWorkspaces(await nexus.workspaces.reorder({
      profileId,
      order: next.map((w) => w.id),
    }));
  };

  const remove = async (w: { id: string; name: string }): Promise<void> => {
    // A browser always needs somewhere to be, so the last space is protected.
    if (workspaces.length <= 1) return;
    const ok = await nexus.dialogs.confirm({
      title: `Delete "${w.name}"?`,
      message: "The space and its tabs are removed. Bookmarks and history are kept.",
    });
    if (!ok) return;
    await nexus.workspaces.delete({ workspaceId: w.id });
    setWorkspaces(await nexus.workspaces.list({ profileId }));
  };

  if (!open) return null;

  return (
    <aside
      className="nx-nodrag flex h-full w-[76px] shrink-0 flex-col items-center gap-2 border-l border-border bg-surface/60 py-2 backdrop-blur-xl"
      aria-label="Workspaces"
    >
      <span className="text-[9px] font-bold uppercase tracking-[0.2em] text-fg-muted">
        Spaces
      </span>

      <div className="nx-scrollbar-y flex w-full flex-1 flex-col items-center gap-1.5 overflow-y-auto">
        {workspaces.map((w, i) => (
          <div key={w.id} className="group relative h-[52px] w-[52px] shrink-0">
            <button
              onClick={() => void nexus.workspaces.switch({ workspaceId: w.id })}
              title={w.name}
              className="nx-btn flex h-full w-full flex-col items-center justify-center gap-0.5 px-1"
              style={{
                background: `linear-gradient(150deg, ${w.color}33, transparent)`,
                border: `1px solid ${w.color}66`,
                boxShadow: `0 0 14px ${w.color}33`,
              }}
            >
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ background: w.color, boxShadow: `0 0 6px ${w.color}` }}
              />
              <span className="w-full truncate text-center text-[9px] leading-tight">
                {w.name}
              </span>
            </button>

            {/* Move up / down / delete, revealed on hover. Reordering is done
                with explicit buttons rather than drag because the rail is 76px
                wide and a drag target that small is unusable. The overlay
                ignores the pointer while hidden, so a click on the tile is
                never swallowed by an invisible control. */}
            <span
              className="pointer-events-none absolute inset-0 flex items-center justify-center gap-0.5 rounded-[10px] opacity-0 transition-opacity group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100"
              style={{ background: "rgb(var(--nx-bg) / 0.88)" }}
            >
              <button
                disabled={i === 0}
                onClick={(e) => {
                  e.stopPropagation();
                  void move(i, -1);
                }}
                aria-label={`Move ${w.name} up`}
                className="nx-btn nx-btn-ghost nx-icon-btn h-4 w-4 disabled:opacity-25"
              >
                <IconChevronUp className="h-3 w-3" />
              </button>
              <button
                disabled={i === workspaces.length - 1}
                onClick={(e) => {
                  e.stopPropagation();
                  void move(i, 1);
                }}
                aria-label={`Move ${w.name} down`}
                className="nx-btn nx-btn-ghost nx-icon-btn h-4 w-4 disabled:opacity-25"
              >
                <IconChevronDown className="h-3 w-3" />
              </button>
              <button
                disabled={workspaces.length <= 1}
                onClick={(e) => {
                  e.stopPropagation();
                  void remove(w);
                }}
                aria-label={`Delete ${w.name}`}
                className="nx-btn nx-btn-ghost nx-icon-btn h-4 w-4 text-danger disabled:opacity-25"
              >
                <IconClose className="h-3 w-3" />
              </button>
            </span>
          </div>
        ))}

        <button
          onClick={() => void create()}
          className="nx-btn nx-btn-ghost h-10 w-10"
          aria-label="New space"
          title="New space"
        >
          <IconPlus />
        </button>
      </div>

      <button
        onClick={onClose}
        className="nx-btn nx-btn-ghost nx-icon-btn h-7 w-7"
        aria-label="Collapse spaces"
        title="Collapse"
      >
        <IconChevronRight />
      </button>
    </aside>
  );
}

/* ------------------------------ tree ------------------------------ */

type Node = { item: Bookmark; depth: number };

function buildTree(items: Bookmark[]): Node[] {
  const byParent = new Map<string | null, Bookmark[]>();
  for (const b of items) {
    const list = byParent.get(b.parentId) ?? [];
    list.push(b);
    byParent.set(b.parentId, list);
  }
  for (const list of byParent.values()) list.sort((a, b) => a.orderIndex - b.orderIndex);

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
