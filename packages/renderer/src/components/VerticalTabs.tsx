import { useEffect, useRef, useState } from "react";
import type { Tab } from "@nexus/shared/types/browser";
import { nexus, hostIcon } from "../lib/api";
import {
  IconChevronLeft,
  IconChevronRight,
  IconClose,
  IconPlus,
  IconVolumeMuted,
} from "./icons";

/**
 * Vertical tab rail.
 *
 * When enabled the horizontal strip is hidden and tabs live in this rail. The
 * rail occupies the full window height and reports its width through the normal
 * content-bounds channel, so the page simply starts to its right - the same
 * mechanism the sidebar uses.
 */
export function VerticalTabs({
  tabs,
  activeId,
  onActivate,
  onClose,
  onNewTab,
}: {
  tabs: Tab[];
  activeId: string | null;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  onNewTab: () => void;
}) {
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const railRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = railRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    el?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  const filtered = query.trim()
    ? tabs.filter((t) =>
        `${t.title} ${t.url}`.toLowerCase().includes(query.trim().toLowerCase()),
      )
    : tabs;

  return (
    <div
      ref={railRef}
      className="nx-nodrag flex h-full shrink-0 flex-col border-r border-border bg-surface transition-[width]"
      style={{ width: collapsed ? 44 : 220 }}
      aria-label="Vertical tabs"
    >
      <div className="flex items-center gap-1 border-b border-border p-2">
        <button
          onClick={() => setCollapsed((c) => !c)}
          className="nx-btn nx-btn-ghost nx-icon-btn h-7 w-7 shrink-0"
          aria-label={collapsed ? "Expand tab rail" : "Collapse tab rail"}
          title={collapsed ? "Expand tab rail" : "Collapse tab rail"}
        >
          {collapsed ? <IconChevronRight /> : <IconChevronLeft />}
        </button>
        {!collapsed && (
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter tabs"
            aria-label="Filter tabs"
            className="nx-field h-7 min-w-0 flex-1 px-2 text-[12px]"
          />
        )}
        <button
          onClick={onNewTab}
          className="nx-btn nx-btn-ghost nx-icon-btn h-7 w-7 shrink-0"
          aria-label="New tab"
          title="New tab (Ctrl+T)"
        >
          <IconPlus />
        </button>
      </div>

      <div className="nx-scrollbar-y flex-1 overflow-y-auto p-1.5">
        {filtered.map((tab) => (
          <div
            key={tab.id}
            onClick={() => onActivate(tab.id)}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                onClose(tab.id);
              }
            }}
            data-active={tab.id === activeId}
            title={`${tab.title}\n${tab.url}`}
            className="nx-tab mb-1 cursor-pointer"
            style={{
              width: "100%",
              maxWidth: "100%",
              flex: "0 0 auto",
              height: 32,
              justifyContent: collapsed ? "center" : undefined,
            }}
          >
            {collapsed ? (
              <span className="text-[11px] font-bold text-accent">
                {hostIcon(tab.url)}
              </span>
            ) : (
              <>
                {tab.favicon ? (
                  <img
                    src={tab.favicon}
                    alt=""
                    className="h-4 w-4 shrink-0 rounded-sm"
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = "none";
                    }}
                  />
                ) : (
                  <span className="w-4 shrink-0 text-center text-[11px] font-bold text-accent">
                    {hostIcon(tab.url)}
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate text-[12px]">
                  {tab.title || "Loading…"}
                </span>
                {tab.isLoading && (
                  <span className="h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-accent border-t-transparent" />
                )}
                {tab.isMuted && (
                  <span className="shrink-0 text-fg-muted" aria-label="Muted">
                    <IconVolumeMuted className="h-3.5 w-3.5" />
                  </span>
                )}
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onClose(tab.id);
                  }}
                  className="nx-nodrag grid h-5 w-5 shrink-0 place-items-center rounded text-fg-muted hover:bg-surface-2 hover:text-fg"
                  aria-label={`Close ${tab.title}`}
                >
                  <IconClose className="h-3 w-3" />
                </button>
              </>
            )}
          </div>
        ))}

        {filtered.length === 0 && !collapsed && (
          <p className="px-2 py-4 text-center text-[12px] text-fg-muted">
            No tabs match
          </p>
        )}
      </div>

      {!collapsed && (
        <div className="border-t border-border p-2 text-[11px] text-fg-muted">
          {tabs.length} tab{tabs.length === 1 ? "" : "s"}
        </div>
      )}
    </div>
  );
}

/** Recently closed tabs panel (Ctrl+Shift+T reopens the newest entry). */
export function RecentlyClosedPanel({
  open,
  onClose,
  onReopen,
}: {
  open: boolean;
  onClose: () => void;
  onReopen: (tabId: string, url: string) => void;
}) {
  const [rows, setRows] = useState<
    Array<{ id: string; url: string; title: string; closedAt: Date }>
  >([]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    void nexus.tabs
      .recentlyClosed()
      .then((r) => {
        if (alive) setRows(r);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="nx-panel fixed left-4 top-[104px] z-[90] w-[360px] overflow-hidden shadow-lg">
      <div className="flex items-center justify-between border-b border-border px-4 py-2">
        <span className="text-[11px] font-semibold uppercase tracking-widest text-accent">
          Recently closed
        </span>
        <span className="flex items-center gap-1">
          {rows.length > 0 && (
            <button
              onClick={() => {
                void nexus.tabs.clearRecentlyClosed().then(() => setRows([]));
              }}
              className="nx-btn nx-btn-ghost h-6 px-2 text-[10.5px]"
              title="Forget every closed tab"
            >
              Clear
            </button>
          )}
          <button onClick={onClose} className="nx-btn nx-btn-ghost nx-icon-btn h-6 w-6" aria-label="Close">
            <IconClose className="h-3.5 w-3.5" />
          </button>
        </span>
      </div>

      <div className="nx-scrollbar-y max-h-[50vh] overflow-y-auto">
        {rows.length === 0 && (
          <p className="px-4 py-4 text-sm text-fg-muted">Nothing closed yet.</p>
        )}
        {rows.map((r, i) => (
          <button
            key={r.id}
            onClick={() => {
              onReopen(r.id, r.url);
              onClose();
            }}
            className="block w-full border-b border-border/40 px-4 py-2 text-left transition-colors hover:bg-surface-2"
          >
            <span className="block truncate text-[13px]">{r.title || r.url}</span>
            <span className="block truncate text-[11px] text-fg-muted">
              {new Date(r.closedAt).toLocaleTimeString()}
              {i === 0 ? " · Ctrl+Shift+T to reopen" : ""}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}