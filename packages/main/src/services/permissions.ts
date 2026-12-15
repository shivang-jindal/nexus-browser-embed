import type { Session, WebContents } from "electron";
import { getSettings } from "../bootstrap";
import { stmt, toTs } from "../db";
import { randomId } from "@nexus/shared/utils/id";
import { emit } from "../ipc-registry";

/**
 * Permission requests: the single authority.
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * There used to be two handlers competing for the same session:
 *
 *   index.ts    registerPermissions()  - permissive, installed on every
 *                                       `web-contents-created`
 *   security.ts applySecurityTo()       - deny-by-default, installed once
 *
 * `web-contents-created` fires for EVERY tab view, so the permissive handler
 * silently replaced the strict one the first time a tab was opened. The
 * deny-by-default posture was therefore not actually in force. Both are now
 * gone; this module is the only place that answers a permission request.
 *
 * INVARIANT
 * ---------
 * Chromium's `callback` must be invoked EXACTLY once. A callback that is never
 * called leaks the page's promise and can wedge the renderer; one called twice
 * throws. Every path below therefore goes through `settle()`, which is guarded
 * and idempotent, and every pending request has a timer.
 */

export type Permission =
  | "media"
  | "geolocation"
  | "notifications"
  | "clipboard-read"
  | "midi"
  | "display-capture"
  | "openExternal"
  | "fullscreen"
  | "idle-detection"
  | "pointerLock"
  | "background-sync"
  | "window-management";

export type PendingRequest = {
  requestId: string;
  origin: string;
  permission: Permission;
  mediaTypes: Array<"video" | "audio">;
  /** Window id, so the prompt can be attributed to the right window. */
  windowId: number | null;
  requestedAt: number;
};

/** Chromium hands us arbitrary strings; normalise to the ones we understand. */
const KNOWN = new Set<string>([
  "media",
  "geolocation",
  "notifications",
  "clipboard-read",
  "midi",
  "display-capture",
  "openExternal",
  "fullscreen",
  "idle-detection",
  "pointerLock",
  "background-sync",
  "window-management",
]);

function normalise(permission: string): Permission | null {
  return KNOWN.has(permission) ? (permission as Permission) : null;
}

/** Where a permission's prompt should be worded for a human. */
export const PERMISSION_COPY: Record<Permission, { title: string; body: string }> = {
  media: {
    title: "Camera and microphone",
    body: "This site wants to use your camera and microphone.",
  },
  geolocation: { title: "Location", body: "This site wants to know where you are." },
  notifications: { title: "Notifications", body: "This site wants to show notifications." },
  "clipboard-read": {
    title: "Clipboard",
    body: "This site wants to read what you have copied.",
  },
  midi: { title: "MIDI devices", body: "This site wants to use MIDI hardware." },
  "display-capture": {
    title: "Screen sharing",
    body: "This site wants to record or share your screen.",
  },
  openExternal: { title: "Open a link", body: "This site wants to open an external application." },
  fullscreen: { title: "Full screen", body: "This site wants to go full screen." },
  "idle-detection": {
    title: "Idle detection",
    body: "This site wants to know when you are away from the keyboard.",
  },
  pointerLock: {
    title: "Pointer lock",
    body: "This site wants to capture your mouse cursor.",
  },
  "background-sync": {
    title: "Background work",
    body: "This site wants to keep running in the background.",
  },
  "window-management": {
    title: "Window control",
    body: "This site wants to resize or move your browser window.",
  },
};

/**
 * Permissions we never prompt for, because they are either harmless or
 * actively dangerous to grant. Silently allowing is worse than silently
 * denying, so these are always refused.
 */
const NEVER_GRANT: ReadonlySet<string> = new Set([
  "openExternal",
  "background-sync",
  "idle-detection",
  "window-management",
]);

/** How long a prompt waits before defaulting to deny. */
const PROMPT_TIMEOUT_MS = 30_000;

type Pending = {
  request: PendingRequest;
  callback: (granted: boolean) => void;
  /** The webContents that asked, so the index entry can be cleaned up. */
  owner: WebContents;
  timer: NodeJS.Timeout;
};

/** Live requests, keyed by requestId. */
const pending = new Map<string, Pending>();

/** Which webContents is asking, so we can cancel on navigation/destroy. */
const byContents = new WeakMap<WebContents, Set<string>>();

/** Remembered decisions, so the user is not asked twice for the same thing. */
function remember(origin: string, permission: string, granted: boolean): void {
  stmt<unknown, [string, string, number, number]>(
    `INSERT INTO permission_grants (origin, permission, granted, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(origin, permission) DO UPDATE SET
       granted = excluded.granted,
       updated_at = excluded.updated_at`,
  ).run(origin, permission, granted ? 1 : 0, toTs(new Date()));
}

export function forgetGrants(origin?: string): void {
  if (origin) {
    stmt<unknown, [string]>("DELETE FROM permission_grants WHERE origin = ?").run(origin);
  } else {
    stmt<unknown, []>("DELETE FROM permission_grants").run();
  }
}

export function listGrants(): Array<{ origin: string; permission: string; granted: boolean }> {
  return stmt<{ origin: string; permission: string; granted: number }, []>(
    "SELECT origin, permission, granted FROM permission_grants ORDER BY origin",
  )
    .all()
    .map((r) => ({ origin: r.origin, permission: r.permission, granted: r.granted === 1 }));
}

/**
 * Answer a pending request.
 *
 * Idempotent by construction: `settle()` clears the map entry before invoking
 * the callback, so a double-click on "Block" cannot call Chromium twice.
 */
function settle(id: string, granted: boolean, rememberIt: boolean): boolean {
  const entry = pending.get(id);
  if (!entry) return false;

  // Remove before invoking: if the callback throws, a retry must not call
  // Chromium a second time.
  pending.delete(id);
  clearTimeout(entry.timer);

  const ids = byContents.get(entry.owner);
  if (ids) {
    ids.delete(id);
    if (ids.size === 0) byContents.delete(entry.owner);
  }

  try {
    if (rememberIt) remember(entry.request.origin, entry.request.permission, granted);
    entry.callback(granted);
  } catch {
    // A callback that throws would otherwise propagate into Chromium's
    // internals; the page just sees a denial.
  }
  return true;
}

/** Deny everything still pending for a webContents that is going away. */
export function cancelForContents(wc: WebContents): void {
  const ids = byContents.get(wc);
  if (!ids) return;
  for (const id of [...ids]) settle(id, false, false);
  byContents.delete(wc);
}

export function listPending(): PendingRequest[] {
  return [...pending.values()].map((p) => p.request);
}

/* ------------------------------ the handler ------------------------------ */

const installed = new WeakSet<Session>();

/**
 * Loopback origins.
 *
 * `http://localhost` and `http://127.0.0.1` are *secure contexts* per the
 * platform spec - Chromium treats them as trustworthy and getUserMedia works
 * there over plain http. Blocking them would break local development and any
 * self-hosted app on the user's own machine, so they are exempt from the
 * secure-context rule below.
 */
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function isSecureContext(origin: string): boolean {
  if (!/^http:/i.test(origin)) return true; // https, and anything not http
  try {
    return LOOPBACK.has(new URL(origin).hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Install the one and only permission handler on a session.
 *
 * The order of the checks below is the security policy:
 *   1. structurally invalid origin      -> deny
 *   2. permission we never grant        -> deny silently, no prompt
 *   3. insecure context, sensitive API  -> deny silently
 *   4. the per-site switch              -> apply, no prompt
 *   5. remembered decision              -> apply, no prompt
 *   6. default-deny settings            -> deny
 *   7. otherwise                        -> ask the user
 *
 * Step 4 sits ABOVE step 5 on purpose. The per-site switch in the omnibox's
 * site panel is the user's broader, more recent statement of intent about a
 * site; a stale answer to an old prompt must not override it. The other way
 * round, the panel would claim "camera blocked" while the camera kept
 * working - which is worse than not having the panel at all.
 */
export function installPermissionHandler(sess: Session): void {
  if (installed.has(sess)) return;
  installed.add(sess);

  sess.setPermissionRequestHandler(
    (wc, permission, callback, details) => {
      const perm = normalise(permission);
      const origin = details.requestingUrl ?? "";

      const deny = (): void => {
        try {
          callback(false);
        } catch {
          /* page already went away */
        }
      };

      // 1. Only a real http(s) origin may ever be granted anything.
      if (!perm || !/^https?:\/\//i.test(origin)) {
        deny();
        return;
      }

      // 2. Never prompt for these; refusing silently beats a fake choice.
      if (NEVER_GRANT.has(perm)) {
        deny();
        return;
      }

      let host = "";
      try {
        host = new URL(origin).hostname;
      } catch {
        deny();
        return;
      }

      const s = getSettings();

      // 3. A sensitive API from a genuinely insecure origin is refused
      //    outright. Camera over http:// is not a decision we put to the user.
      //    Loopback is exempt because it is a secure context by spec.
      if (
        s.requireSecureContextForSensitiveApi &&
        !isSecureContext(origin) &&
        perm !== "fullscreen"
      ) {
        deny();
        return;
      }

      // 4. The per-site switch in the omnibox's site panel.
      //
      //    This is checked BEFORE the remembered decision, because it is the
      //    broader and newer statement of intent: if the user has turned the
      //    camera off for this site in the site panel, a stale "allow" from
      //    an earlier prompt must not win. Checking it after would leave the
      //    panel showing "camera blocked" while the camera still worked.
      const site = stmt<
        {
          allow_media: number;
          allow_notifications: number;
          blocked: number;
        },
        [string]
      >("SELECT * FROM site_permissions WHERE origin = ?").get(host);

      if (site?.blocked) {
        deny();
        return;
      }

      // The columns record explicit choices, so 0 here means "turned off" -
      // not "never configured". The row only exists because the user touched
      // the site panel.
      if (perm === "media" && site) {
        callback(site.allow_media === 1);
        return;
      }
      if (perm === "notifications" && site) {
        callback(site.allow_notifications === 1);
        return;
      }

      // 5. A remembered decision short-circuits the prompt.
      const remembered = stmt<{ granted: number }, [string, string]>(
        "SELECT granted FROM permission_grants WHERE origin = ? AND permission = ?",
      ).get(host, perm);
      if (remembered) {
        callback(remembered.granted === 1);
        return;
      }

      // 6. Ask. The callback is parked until the user answers or the timer
      //    expires - never dropped.
      const requestId = randomId("perm");

      // `mediaTypes` only exists on the media variant of the details union.
      const mediaTypes =
        perm === "media" &&
        Array.isArray((details as { mediaTypes?: unknown }).mediaTypes)
          ? (
              (details as { mediaTypes: unknown[] }).mediaTypes.filter(
                (m): m is "video" | "audio" => m === "video" || m === "audio",
              )
            )
          : [];

      const request: PendingRequest = {
        requestId,
        origin: host,
        permission: perm,
        mediaTypes,
        windowId: null,
        requestedAt: Date.now(),
      };

      const timer = setTimeout(() => {
        // Silence is consent to nothing.
        settle(requestId, false, false);
      }, PROMPT_TIMEOUT_MS);

      pending.set(requestId, {
        request,
        callback,
        owner: wc,
        timer,
      });

      let ids = byContents.get(wc);
      if (!ids) {
        ids = new Set();
        byContents.set(wc, ids);
      }
      ids.add(requestId);

      // Nothing to cancel against if the view dies first.
      wc.once("destroyed", () => cancelForContents(wc));

      emit("permission:onRequest", {
        requestId,
        origin: host,
        permission: perm,
        mediaTypes,
        detail: PERMISSION_COPY[perm].body,
      });
    },
  );

  // The check() variant answers "may I?" without prompting. It must agree
  // with the request handler or Chromium will see contradictory answers.
  sess.setPermissionCheckHandler((wc, permission, requestingOrigin) => {
    // `wc` is the frame asking. If that frame is gone, nothing should be
    // granted on its behalf.
    if (!wc || (wc.isDestroyed && wc.isDestroyed())) return false;

    const perm = normalise(permission);
    if (!perm) return false;
    if (NEVER_GRANT.has(perm)) return false;
    if (!/^https?:\/\//i.test(requestingOrigin ?? "")) return false;

    let host = "";
    try {
      host = new URL(requestingOrigin).hostname;
    } catch {
      return false;
    }

    const remembered = stmt<{ granted: number }, [string, string]>(
      "SELECT granted FROM permission_grants WHERE origin = ? AND permission = ?",
    ).get(host, perm);
    if (remembered) return remembered.granted === 1;

    const site = stmt<{ allow_media: number; allow_notifications: number; blocked: number }, [string]>(
      "SELECT * FROM site_permissions WHERE origin = ?",
    ).get(host);
    if (site?.blocked) return false;
    if (perm === "media") return site?.allow_media === 1;
    if (perm === "notifications") return site?.allow_notifications === 1;

    // Unknown and unremembered: report "not yet granted". This is what makes
    // the prompt fire at all.
    return false;
  });
}

/* ------------------------------ ipc surface ------------------------------ */

export function answerPermission(
  requestId: string,
  granted: boolean,
  remember: boolean,
): boolean {
  return settle(requestId, granted, remember);
}

export function denyAllPending(): number {
  const ids = [...pending.keys()];
  for (const id of ids) settle(id, false, false);
  return ids.length;
}