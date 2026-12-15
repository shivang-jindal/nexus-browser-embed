import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { nexus } from "../lib/api";

/**
 * Page context menu.
 *
 * Chromium's own menu is suppressed: it cannot be styled, and its actions run
 * inside the page's process. This renders in the chrome and asks main to
 * perform the action instead, so a hostile page never gets to decide what its
 * context menu does.
 *
 * Position is clamped to the viewport and flipped when it would overflow, so
 * the menu is always fully on screen.
 */

type Item = {
  id: string;
  label: string;
  kind: "normal" | "danger" | "checkbox";
  checked: boolean;
  disabled: boolean;
  accelerator: string | null;
};

type Payload = {
  menuId: string;
  x: number;
  y: number;
  kind: string;
  linkUrl: string | null;
  pageUrl: string;
  pageTitle: string;
  labelText: string;
  selectionText: string;
  canGoBack: boolean;
  canGoForward: boolean;
  items: Item[];
};

const MENU_W = 248;
const ROW_H = 28;

export function ContextMenu() {
  const [menu, setMenu] = useState<Payload | null>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const off = nexus.events.on("page:onContextMenu", (payload: Payload) => {
      setMenu(payload);
    });
    return off;
  }, []);

  // Dismiss on anything that means "the user moved on".
  useEffect(() => {
    if (!menu) return;

    const close = (): void => setMenu(null);
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") close();
    };

    // Defer so the click that opened the menu does not immediately close it.
    const t = setTimeout(() => {
      window.addEventListener("mousedown", close);
      window.addEventListener("blur", close);
      window.addEventListener("resize", close);
    }, 0);
    document.addEventListener("keydown", onKey);

    // The tab navigating away invalidates the menu's actions.
    const offNav = nexus.events.on("tabs:onUpdated", () => close());

    return () => {
      clearTimeout(t);
      window.removeEventListener("mousedown", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      document.removeEventListener("keydown", onKey);
      offNav();
    };
  }, [menu]);

  // Clamp into the viewport once the real height is known.
  useLayoutEffect(() => {
    if (!menu || !ref.current) return;
    const h = ref.current.offsetHeight;
    const maxY = window.innerHeight - h - 6;
    const maxX = window.innerWidth - MENU_W - 6;
    setPos({
      x: Math.max(6, Math.min(menu.x, maxX)),
      y: Math.max(6, Math.min(menu.y, Math.max(6, maxY))),
    });
  }, [menu]);

  if (!menu) return null;

  const pick = (item: Item): void => {
    if (item.disabled || item.label === "") return;
    setMenu(null);
    void nexus.page.contextMenu({ menuId: menu.menuId, itemId: item.id });
  };

  return (
    <div
      ref={ref}
      className="nx-glass fixed z-[200] select-none overflow-hidden py-1"
      style={{ left: pos.x, top: pos.y, width: MENU_W, maxHeight: "80vh" }}
      role="menu"
      aria-label="Page context menu"
      onContextMenu={(e) => e.preventDefault()}
    >
      {menu.pageTitle && (
        <div className="border-b border-border px-3 pb-1.5 pt-1">
          <p className="truncate text-[11px] font-semibold">{menu.pageTitle}</p>
          <p className="truncate text-[9.5px] text-fg-muted">{hostOf(menu.pageUrl)}</p>
        </div>
      )}

      <div className="nx-scrollbar-y max-h-[70vh] overflow-y-auto">
        {menu.items.map((item, i) => {
          if (item.label === "") {
            return <div key={`sep-${i}`} className="my-1 h-px bg-border" />;
          }
          return (
            <button
              key={item.id}
              role="menuitem"
              disabled={item.disabled}
              onClick={() => pick(item)}
              className="flex w-full items-center gap-2 px-3 text-left text-[12px] transition-colors"
              style={{
                height: ROW_H,
                color: item.disabled
                  ? "rgb(var(--nx-fg-muted) / 0.45)"
                  : item.kind === "danger"
                    ? "rgb(var(--nx-danger))"
                    : "rgb(var(--nx-fg))",
              }}
              onMouseEnter={(e) => {
                if (item.disabled) return;
                e.currentTarget.style.background = "rgb(var(--nx-accent) / 0.14)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "transparent";
              }}
            >
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.accelerator && (
                <span className="shrink-0 text-[10px] text-fg-muted">
                  {item.accelerator}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}