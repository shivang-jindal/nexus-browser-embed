import { useCallback, useEffect, useState } from "react";
import { nexus } from "../lib/api";

/**
 * Window Manager panel.
 *
 * Lists every open Nexus window, lets the user switch focus between them,
 * create new windows, close them, and minimize / maximise the current window.
 *
 * Built on the windows:* IPC channels registered in main's system handlers.
 */

type Window = {
  windowId: number;
  workspaceId: string;
  workspaceName: string | null;
  focused: boolean;
};

/** Edges a window can snap to. Mirrors the `windows:snap` channel. */
type SnapEdge = "left" | "right" | "top" | "bottom" | "maximize";

export function WindowPanel({ onClose }: { onClose: () => void }) {
  const [windows, setWindows] = useState<Window[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    void nexus.windows
      .list()
      .then((ws) => setWindows(ws))
      .catch(() => {});
  }, []);
  useEffect(load, [load]);

  /*
   * Focus moves are announced by main, so the list stays honest without the
   * panel having to poll. Without this the "active" marker sat on whichever
   * window was focused when the panel happened to open.
   */
  useEffect(() => {
    const off = nexus.events.on("windows:onFocus", () => load());
    return off;
  }, [load]);

  const createWindow = async (): Promise<void> => {
    setBusy(true);
    try {
      await nexus.windows.create({});
      load();
    } catch {
      /* create failure is non-fatal */
    } finally {
      setBusy(false);
    }
  };

  const focusWindow = async (windowId: number): Promise<void> => {
    await nexus.windows.focus({ windowId });
    load();
  };

  const closeWindow = async (windowId: number): Promise<void> => {
    await nexus.windows.close({ windowId });
    load();
  };

  const minimizeWindow = async (): Promise<void> => {
    await nexus.windows.minimize();
  };

  const toggleMaximizeWindow = async (): Promise<void> => {
    await nexus.windows.toggleMaximize();
  };

  const tileWindows = async (): Promise<void> => {
    await nexus.windows.tile();
    load();
  };

  const cascadeWindows = async (): Promise<void> => {
    await nexus.windows.cascade();
    load();
  };

  const snapWindow = async (edge: SnapEdge): Promise<void> => {
    await nexus.windows.snap({ edge });
  };

  return (
    <div className="nx-nodrag relative flex h-full w-[244px] shrink-0 flex-col border-r border-border bg-surface/85 backdrop-blur-xl">
      <span className="nx-rail-trace" aria-hidden />
      <header className="flex items-start gap-1.5 border-b border-border px-3 py-2">
        <div className="min-w-0 flex-1">
          <h2 className="nx-gradient-text truncate text-[11px] font-bold uppercase tracking-[0.2em]">
            Window Manager
          </h2>
          <p className="mt-0.5 truncate text-[10px] text-fg-muted">
            Open windows across this session
          </p>
        </div>
        <button
          onClick={onClose}
          className="nx-btn nx-btn-ghost h-5 w-5 shrink-0 text-[11px]"
          aria-label="Close panel"
        >
          ‹
        </button>
      </header>

      {windows.length === 0 && (
        <p className="px-1 py-6 text-center text-[12px] leading-relaxed text-fg-muted">
          No windows open.
        </p>
      )}

      {windows.map((w) => {
        const isCurrent = w.focused;
        return (
          <div
            key={w.windowId}
            className="flex items-center gap-2 border-b border-border/40 py-2 last:border-0"
          >
            <span
              className="mt-[3px] text-[11px]"
              style={{
                color: isCurrent
                  ? "rgb(var(--nx-accent))"
                  : "rgb(var(--nx-fg-muted))",
              }}
            >
              {isCurrent ? "●" : "○"}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[12.5px]">
                Window #{w.windowId}
                {isCurrent && (
                  <span className="ml-1.5 text-[10px] font-normal text-accent">
                    active
                  </span>
                )}
              </p>
              <p className="text-[11px] text-fg-muted">
                {w.workspaceName ?? `Workspace ${w.workspaceId.slice(0, 8)}`}
              </p>
            </div>
            <div className="flex gap-1">
              <button
                onClick={() => void focusWindow(w.windowId)}
                disabled={isCurrent}
                className="nx-btn nx-btn-ghost h-6 shrink-0 px-2 text-[10px] disabled:opacity-50"
              >
                Focus
              </button>
              <button
                onClick={() => void closeWindow(w.windowId)}
                disabled={windows.length === 1}
                className="nx-btn nx-btn-ghost h-6 shrink-0 px-2 text-[10px] disabled:opacity-50"
                style={{ color: "rgb(var(--nx-danger))" }}
              >
                ✕
              </button>
            </div>
          </div>
        );
      })}

      <div className="mt-4 border-t border-border pt-3">
        <div className="flex items-center gap-2">
          <button
            disabled={busy}
            onClick={() => void createWindow()}
            className="nx-btn nx-btn-primary flex-1 px-3 py-2 text-[11.5px] disabled:opacity-50"
          >
            {busy ? "Creating…" : "New Window"}
          </button>
          <button
            onClick={() => void minimizeWindow()}
            className="nx-btn nx-btn-ghost h-7 w-7 text-[11px]"
            title="Minimise this window"
            aria-label="Minimise this window"
          >
            ─
          </button>
          <button
            onClick={() => void toggleMaximizeWindow()}
            className="nx-btn nx-btn-ghost h-7 w-7 text-[11px]"
            title="Maximise or restore this window"
            aria-label="Maximise or restore this window"
          >
            □
          </button>
        </div>
      </div>

      {/*
        Arrange. These act on the whole set of windows rather than one, which
        is why they are separate from the per-window focus and close buttons
        above.
      */}
      {windows.length > 1 && (
        <div className="mt-3 border-t border-border pt-3">
          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.22em] text-accent">
            Arrange
          </p>
          <div className="flex gap-1.5">
            <button
              onClick={() => void tileWindows()}
              className="nx-btn nx-btn-ghost flex-1 px-2 py-1.5 text-[11px]"
              title="Tile every open window into a grid"
            >
              Tile
            </button>
            <button
              onClick={() => void cascadeWindows()}
              className="nx-btn nx-btn-ghost flex-1 px-2 py-1.5 text-[11px]"
              title="Stagger the windows so each title bar is reachable"
            >
              Cascade
            </button>
          </div>
        </div>
      )}

      {/* Snap. Acts on whichever window is in front. */}
      <div className="mt-3 border-t border-border pt-3">
        <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.22em] text-accent">
          Snap this window
        </p>
        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              ["left", "Left"],
              ["maximize", "Max"],
              ["right", "Right"],
              ["top", "Top"],
              ["bottom", "Bottom"],
            ] as const
          ).map(([edge, label]) => (
            <button
              key={edge}
              onClick={() => void snapWindow(edge)}
              className="nx-btn nx-btn-ghost flex h-9 flex-col items-center justify-center gap-1 py-1"
              title={`Snap to the ${label.toLowerCase()}`}
              aria-label={`Snap to the ${label.toLowerCase()}`}
            >
              <SnapIcon edge={edge} />
              <span className="text-[9px] leading-none text-fg-muted">{label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * A small diagram of where the window will land.
 *
 * Box-drawing glyphs were tried first and read as decoration rather than
 * instruction - "left" and "right" looked like the same mark. A picture of the
 * result is unambiguous at a glance, which is the whole job of the control.
 */
function SnapIcon({ edge }: { edge: SnapEdge }) {
  const box = "relative h-3.5 w-5 rounded-[2px] border border-fg-muted/60";
  const fill = "absolute bg-accent/70";

  if (edge === "maximize") {
    return <span className={box} />;
  }
  if (edge === "left") {
    return (
      <span className={box}>
        <span className={`${fill} inset-y-0 left-0 w-1/2 rounded-l-[1px]`} />
      </span>
    );
  }
  if (edge === "right") {
    return (
      <span className={box}>
        <span className={`${fill} inset-y-0 right-0 w-1/2 rounded-r-[1px]`} />
      </span>
    );
  }
  if (edge === "top") {
    return (
      <span className={box}>
        <span className={`${fill} inset-x-0 top-0 h-1/2 rounded-t-[1px]`} />
      </span>
    );
  }
  return (
    <span className={box}>
      <span className={`${fill} inset-x-0 bottom-0 h-1/2 rounded-b-[1px]`} />
    </span>
  );
}
