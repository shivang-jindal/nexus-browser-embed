import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { nexus } from "../lib/api";

/**
 * Permission prompt.
 *
 * Shown at the top of the chrome when a page asks for a capability. Three
 * answers, because "always" and "once" are genuinely different decisions:
 *
 *   Block          deny, and remember the denial for this origin
 *   Block once     deny this request, ask again next time
 *   Allow          grant, and remember it for this origin
 *
 * The prompt deliberately does NOT auto-dismiss on its own. The main process
 * already expires unanswered requests after 30 seconds and denies them, so a
 * prompt left alone resolves safely - but a prompt the user is looking at
 * should not vanish under them.
 *
 * Requests are answered strictly oldest-first: a page that fires five prompts
 * must not be able to have the fifth answered while the first is ignored.
 */

type Request = {
  requestId: string;
  origin: string;
  permission: string;
  mediaTypes: Array<"video" | "audio">;
  detail: string | null;
};

const COPY: Record<string, { title: string; body: string; icon: string }> = {
  media: { title: "Camera and microphone", body: "", icon: "◉" },
  geolocation: { title: "Location", body: "", icon: "◎" },
  notifications: { title: "Notifications", body: "", icon: "◈" },
  "clipboard-read": { title: "Clipboard", body: "", icon: "⎘" },
  midi: { title: "MIDI devices", body: "", icon: "♪" },
  "display-capture": { title: "Screen sharing", body: "", icon: "▣" },
  openExternal: { title: "External application", body: "", icon: "↗" },
  fullscreen: { title: "Full screen", body: "", icon: "⛶" },
  "idle-detection": { title: "Idle detection", body: "", icon: "◐" },
  pointerLock: { title: "Pointer lock", body: "", icon: "✛" },
  "background-sync": { title: "Background work", body: "", icon: "↻" },
  "window-management": { title: "Window control", body: "", icon: "▤" },
};

export function PermissionPrompt() {
  const [queue, setQueue] = useState<Request[]>([]);

  // Drain anything that was already pending when this window mounted, then
  // follow the live event.
  useEffect(() => {
    let alive = true;
    void nexus.permission
      .pending()
      .then((rows) => alive && setQueue(rows))
      .catch(() => {});

    const off = nexus.events.on("permission:onRequest", (req: Request) => {
      setQueue((prev) =>
        prev.some((p) => p.requestId === req.requestId) ? prev : [...prev, req],
      );
    });

    return () => {
      alive = false;
      off();
    };
  }, []);

  const current = queue[0];
  if (!current) return null;

  const copy = COPY[current.permission] ?? {
    title: current.permission,
    body: "",
    icon: "?",
  };

  const answer = (granted: boolean, remember: boolean): void => {
    // Remove locally first so a double-click cannot queue two answers; the
    // main process is idempotent regardless.
    setQueue((prev) => prev.filter((p) => p.requestId !== current.requestId));
    void nexus.permission
      .answer({ requestId: current.requestId, granted, remember })
      .catch(() => {});
  };

  const mediaDetail =
    current.permission === "media" && current.mediaTypes.length > 0
      ? current.mediaTypes
          .map((m) => (m === "video" ? "camera" : "microphone"))
          .join(" and ")
      : null;

  return createPortal(
    <div
      className="nx-nodrag pointer-events-none fixed inset-x-0 top-0 z-[9999] flex justify-center p-3"
      role="alertdialog"
      aria-live="assertive"
      aria-label={`Permission request from ${current.origin}`}
    >
      <div className="nx-glass nx-wire-corners pointer-events-auto w-full max-w-[520px] px-4 py-3">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent/12 text-[15px] text-accent">
            {copy.icon}
          </span>

          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold leading-tight">
              {current.origin}
            </p>
            <p className="mt-0.5 text-[12px] leading-snug">
              wants to use your{" "}
              <span className="font-semibold text-accent">
                {mediaDetail ?? copy.title.toLowerCase()}
              </span>
            </p>
            {current.detail && (
              <p className="mt-1 text-[11px] leading-snug text-fg-muted">
                {current.detail}
              </p>
            )}
            {queue.length > 1 && (
              <p className="mt-1 text-[10px] text-fg-muted">
                {queue.length - 1} more waiting
              </p>
            )}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap justify-end gap-1.5">
          <button
            onClick={() => answer(false, true)}
            className="nx-btn nx-btn-ghost px-2.5 py-1.5 text-[11.5px]"
          >
            Block
          </button>
          <button
            onClick={() => answer(false, false)}
            className="nx-btn nx-btn-ghost px-2.5 py-1.5 text-[11.5px]"
          >
            Block once
          </button>
          <button
            onClick={() => answer(true, true)}
            className="nx-btn nx-btn-primary px-3 py-1.5 text-[11.5px]"
          >
            Allow
          </button>
        </div>
      </div>
    </div>,
    // Portalled to the document body on purpose. The chrome's own layout
    // container is `overflow: hidden` so page views can sit behind it, which
    // meant an absolutely positioned prompt at top-0 was clipped by the chrome
    // and overlapped the tab strip - visible as a half-cut dialog sitting on
    // top of the tabs. Rendering at the top level removes both problems.
    document.body,
  );
}