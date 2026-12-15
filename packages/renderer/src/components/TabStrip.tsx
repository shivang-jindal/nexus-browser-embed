import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Tab } from "@nexus/shared/types/browser";
import { nexus, NEW_TAB_URL, hostIcon, prettyUrl } from "../lib/api";
import { IconClose, IconMoon, IconPlus, IconPower, IconVolume } from "./icons";

type Props = {
  tabs: Tab[];
  activeId: string | null;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  onNewTab: () => void;
  /**
   * Which tabs are hibernated, and which are pinned against it.
   *
   * The strip shows a sleeping tab as asleep - dimmed, with a moon - so the
   * state is visible rather than something the user has to remember.
   */
  sleeping?: Record<string, { asleep: boolean; pinned: boolean }>;
};

export function TabStrip({
  tabs,
  activeId,
  onActivate,
  onClose,
  onNewTab,
  sleeping = {},
}: Props) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [overSide, setOverSide] = useState<"before" | "after" | null>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  /** The tab context menu, if it is open. */
  const [menu, setMenu] = useState<{
    tabId: string;
    x: number;
    y: number;
  } | null>(null);
  /**
   * The hover preview card.
   *
   * Null means "not hovering anything"; `data` is null while the capture is
   * still in flight or when it failed, in which case the card shows the title
   * and URL instead of a picture.
   */
  const [peek, setPeek] = useState<{
    tabId: string;
    x: number;
    y: number;
    data: string | null;
  } | null>(null);
  /** Thumbnails already captured, so a second hover is instant. */
  const thumbs = useRef(new Map<string, string | null>());

  // Keep the active tab scrolled into view when it changes from elsewhere.
  useEffect(() => {
    const el = stripRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeId]);

  const onDrop = (targetId: string) => {
    if (!dragId || dragId === targetId) return reset();
    const from = tabs.findIndex((t) => t.id === dragId);
    let to = tabs.findIndex((t) => t.id === targetId);
    if (overSide === "after") to += 1;
    if (from < to) to -= 1;
    if (from !== to) void nexus.tabs.move({ workspaceId: "", from, to });
    reset();
  };

  const reset = () => {
    setDragId(null);
    setOverId(null);
    setOverSide(null);
  };

  /* --------------------------- tab context menu --------------------------- */

  /**
   * Open the tab menu under the pointer.
   *
   * The menu is a local popover rather than the page context menu: the page
   * context menu is driven from the main process and belongs to the web page,
   * not to the tab strip.
   */
  const openMenu = (tabId: string, e: React.MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(e.clientX, window.innerWidth - 220);
    const y = Math.min(e.clientY, window.innerHeight - 190);
    setMenu({ tabId, x: Math.max(8, x), y: Math.max(8, y) });
  };

  /** Dismiss the menu on the next click anywhere, or on Escape. */
  useEffect(() => {
    if (!menu) return;
    const dismiss = (): void => setMenu(null);
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") dismiss();
    };
    window.addEventListener("mousedown", dismiss);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("mousedown", dismiss);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", dismiss);
    };
  }, [menu]);

  /** Run a menu action against the tab the menu belongs to. */
  const runMenu = (fn: (tabId: string) => void): void => {
    if (!menu) return;
    fn(menu.tabId);
    setMenu(null);
  };

  /* ------------------------------ tab peek ------------------------------ */

  /**
   * How long the pointer has to rest on a tab before the preview appears.
   *
   * Without a delay the card would flash on every pass of the mouse across
   * the strip, which is the single fastest way to make a feature annoying.
   */
  const PEEK_DELAY_MS = 420;

  const peekTimer = useRef<number | null>(null);
  /** The tab the capture is for, so a stale result can be discarded. */
  const peekTarget = useRef<string | null>(null);

  const cancelPeek = (): void => {
    if (peekTimer.current !== null) {
      window.clearTimeout(peekTimer.current);
      peekTimer.current = null;
    }
    peekTarget.current = null;
    setPeek(null);
  };

  const startPeek = (tab: Tab, e: React.MouseEvent): void => {
    // A tab that is already asleep has no picture to show.
    if (sleeping[tab.id]?.asleep) return;

    cancelPeek();
    peekTarget.current = tab.id;

    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = Math.min(rect.left, window.innerWidth - 300);
    const y = Math.min(rect.bottom + 6, window.innerHeight - 230);

    // Show the card straight away with no picture, then fill it in.
    setPeek({ tabId: tab.id, x: Math.max(8, x), y: Math.max(8, y), data: null });

    const cached = thumbs.current.get(tab.id);
    if (cached !== undefined) {
      setPeek((cur) => (cur?.tabId === tab.id ? { ...cur, data: cached } : cur));
      return;
    }

    peekTimer.current = window.setTimeout(() => {
      peekTimer.current = null;
      void nexus.tabs
        .thumbnail({ tabId: tab.id })
        .then((data) => {
          thumbs.current.set(tab.id, data);
          if (peekTarget.current !== tab.id) return;
          setPeek((cur) =>
            cur?.tabId === tab.id ? { ...cur, data } : cur,
          );
        })
        .catch(() => {
          thumbs.current.set(tab.id, null);
        });
    }, PEEK_DELAY_MS);
  };

  return (
    <div
      ref={stripRef}
      className="nx-tabstrip flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overflow-y-hidden px-1"
    >
      {tabs.map((tab) => {
        const active = tab.id === activeId;
        return (
          <div
            key={tab.id}
            draggable={!tab.isPinned}
            onDragStart={() => setDragId(tab.id)}
            onDragEnd={reset}
            onDragOver={(e) => {
              e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect();
              setOverId(tab.id);
              setOverSide(e.clientX < r.left + r.width / 2 ? "before" : "after");
            }}
            onDrop={() => overId && onDrop(tab.id)}
            onContextMenu={(e) => openMenu(tab.id, e)}
            onMouseEnter={(e) => startPeek(tab, e)}
            onMouseLeave={cancelPeek}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                onClose(tab.id);
              } else if (e.button === 0) {
                onActivate(tab.id);
              }
            }}
            data-active={active}
            data-dragging={dragId === tab.id}
            data-dropbefore={overId === tab.id && overSide === "before"}
            data-dropafter={overId === tab.id && overSide === "after"}
            title={`${tab.title}\n${prettyUrl(tab.url)}`}
            className="nx-tab group relative cursor-default"
            style={{
              width: tab.isPinned ? 40 : 200,
              // Grow to fill the strip, but never balloon a lone tab across the
              // whole window.
              maxWidth: tab.isPinned ? 40 : 260,
              flex: tab.isPinned ? "0 0 auto" : "1 1 0",
            }}
          >
            {/*
              The favicon slot doubles as the loading indicator.

              Chrome replaces the favicon with a spinner while the page loads
              and swaps the favicon back when it commits, rather than showing
              both at once. It also means the strip never reflows when a load
              starts or ends - the slot is a fixed 16px either way.
            */}
            {tab.isLoading ? (
              <span
                role="progressbar"
                aria-label={`Loading ${tab.title || tab.url}`}
                className="grid h-4 w-4 shrink-0 place-items-center"
              >
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-accent/25 border-t-accent" />
              </span>
            ) : tab.favicon ? (
              <img
                src={tab.favicon}
                alt=""
                className="h-4 w-4 shrink-0 rounded-sm"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = "none";
                }}
              />
            ) : (
              <span className="w-4 shrink-0 text-center text-xs font-bold text-accent">
                {hostIcon(tab.url)}
              </span>
            )}

            {!tab.isPinned && (
              <span className="min-w-0 flex-1 truncate text-[13px]">
                {tab.title || ""}
              </span>
            )}

            {tab.isAudible && !tab.isMuted && (
              <span className="shrink-0 text-accent" aria-label="Playing audio">
                <IconVolume className="h-3.5 w-3.5" />
              </span>
            )}

            {/*
              The sleeping marker.

              A hibernated tab has no renderer behind it, so clicking it has to
              rebuild the page. The moon says so before the click, not after.
            */}
            {sleeping[tab.id]?.asleep && (
              <span
                className="shrink-0 text-fg-muted"
                title="This tab is asleep - click to wake it"
                aria-label="This tab is asleep"
              >
                <IconMoon className="h-3.5 w-3.5" />
              </span>
            )}
            {sleeping[tab.id]?.pinned && !sleeping[tab.id]?.asleep && (
              <span
                className="shrink-0 text-fg-muted"
                title="This tab is kept awake"
                aria-label="This tab is kept awake"
              >
                <IconPower className="h-3.5 w-3.5" />
              </span>
            )}

            {!tab.isPinned && (
              /*
                Hover only, including on the active tab.

                The active tab used to force this visible, which meant a strip
                of tabs was a row of permanently-visible X buttons - visually
                noisy, and it competed with the title for the eye. Chrome only
                reveals it under the pointer, so this does too.

                The wrapper reserves the 20px so the title does not reflow on
                hover, and the button inside is made non-interactive while
                hidden - an opacity-0 button is still clickable, which would
                close a tab when the user aimed at its title.
              */
              <span className="grid h-5 w-5 shrink-0 place-items-center">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onClose(tab.id);
                  }}
                  onMouseDown={(e) => e.stopPropagation()}
                  className="nx-nodrag grid h-5 w-5 place-items-center rounded text-fg-muted opacity-0 transition-opacity hover:bg-surface-2 hover:text-fg focus-visible:opacity-100 pointer-events-none group-hover:pointer-events-auto group-hover:opacity-100"
                  aria-label={`Close ${tab.title || tab.url}`}
                  tabIndex={-1}
                >
                  <IconClose className="h-3 w-3" />
                </button>
              </span>
            )}
          </div>
        );
      })}

      <button
        onClick={onNewTab}
        className="nx-nodrag grid h-[34px] w-8 shrink-0 place-items-center rounded-md text-fg-muted transition-colors hover:bg-surface-2 hover:text-accent"
        aria-label="New tab"
        title="New tab (Ctrl+T)"
      >
        <IconPlus className="h-4 w-4" />
      </button>

      {/*
        The tab menu.

        It is portalled to the body: the strip is a horizontally scrolling
        container, and a menu rendered inside it would be clipped by that
        container's overflow.
      */}
      {/*
        The hover preview.

        Portalled like the menu: the strip is a scrolling container and would
        clip it.
      */}
      {peek &&
        createPortal(
          <div
            className="nx-panel pointer-events-none fixed z-[940] w-[288px] overflow-hidden shadow-xl"
            style={{ left: peek.x, top: peek.y }}
            role="tooltip"
            aria-label="Tab preview"
          >
            {peek.data ? (
              <img
                src={peek.data}
                alt=""
                className="block h-[162px] w-full bg-surface-2 object-cover object-top"
              />
            ) : (
              <div className="grid h-[162px] w-full place-items-center bg-surface-2 text-[11px] text-fg-muted">
                {sleeping[peek.tabId]?.asleep ? "asleep" : "…"}
              </div>
            )}
            {(() => {
              const tab = tabs.find((t) => t.id === peek.tabId);
              if (!tab) return null;
              return (
                <div className="border-t border-border px-3 py-2">
                  <p className="truncate text-[12px]">{tab.title || tab.url}</p>
                  <p className="mt-0.5 truncate text-[10.5px] text-fg-muted">
                    {prettyUrl(tab.url)}
                  </p>
                </div>
              );
            })()}
          </div>,
          document.body,
        )}

      {menu &&
        createPortal(
          <div
            className="nx-panel fixed z-[950] w-[212px] overflow-hidden py-1 shadow-xl"
            style={{ left: menu.x, top: menu.y }}
            onMouseDown={(e) => e.stopPropagation()}
            role="menu"
            aria-label="Tab menu"
          >
            <MenuRow
              label={
                sleeping[menu.tabId]?.asleep
                  ? "Wake this tab"
                  : "Put this tab to sleep"
              }
              hint={
                sleeping[menu.tabId]?.asleep ? "rebuild the page" : "free its memory"
              }
              onClick={() =>
                runMenu((id) => {
                  if (sleeping[id]?.asleep) void nexus.tabs.wake({ tabId: id });
                  else void nexus.tabs.hibernate({ tabId: id });
                })
              }
            />
            <MenuRow
              label={
                sleeping[menu.tabId]?.pinned
                  ? "Allow this tab to sleep"
                  : "Keep this tab awake"
              }
              hint="never sleep it automatically"
              onClick={() =>
                runMenu((id) =>
                  nexus.tabs.setSleeping({
                    tabId: id,
                    pinned: !sleeping[id]?.pinned,
                  }),
                )
              }
            />
            <div className="my-1 h-px bg-border" />
            <MenuRow label="Close tab" onClick={() => runMenu((id) => onClose(id))} />
          </div>,
          document.body,
        )}
    </div>
  );
}

/** One row of the tab menu. */
function MenuRow({
  label,
  hint,
  onClick,
}: {
  label: string;
  hint?: string;
  onClick: () => void;
}) {
  return (
    <button
      role="menuitem"
      onClick={onClick}
      className="flex w-full items-baseline gap-2 px-3 py-1.5 text-left text-[12px] transition-colors hover:bg-surface-2"
    >
      <span className="flex-1 truncate">{label}</span>
      {hint && <span className="shrink-0 text-[10px] text-fg-muted">{hint}</span>}
    </button>
  );
}

export { NEW_TAB_URL };