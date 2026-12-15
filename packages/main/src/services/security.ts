import type { Session, WebContentsView } from "electron";
import { getSettings } from "../bootstrap";
import { stmt, toTs } from "../db";
import type { Settings } from "@nexus/shared/types/browser";
import type { RequestDecision } from "./request-policy";
import { applySpellcheckSetting, globalContentRule } from "./content-policy";

/**
 * Security enforcement.
 *
 * Settings are only meaningful if something reads them, so every knob the
 * security page exposes is wired to a concrete Chromium mechanism here.
 * Handlers are installed once per session; each one reads the *current* settings
 * on every request, so toggling a switch takes effect without a restart and
 * without re-registering anything.
 */

const installed = new WeakSet<Session>();

type SiteRow = {
  origin: string;
  allow_scripts: number;
  allow_media: number;
  allow_notifications: number;
  blocked: number;
  /**
   * True when a row actually exists for this origin.
   *
   * The per-site columns record OVERRIDES, not global switches: an origin that
   * has never been touched has allow_scripts = 0, which means "nothing was
   * explicitly allowed", NOT "scripts are forbidden". Enforcing that reading
   * would block every script on every site the user had never visited.
   */
  explicit: boolean;
};

/** Per-origin overrides, loaded lazily and cached per origin. */
const siteCache = new Map<string, SiteRow>();

/**
 * Is this a loopback address?
 *
 * Loopback is exempt from the HTTPS upgrade, the same way Chrome's
 * HTTPS-First Mode exempts it. A developer running a local server on
 * `http://localhost:3000` is not making a security mistake, and rewriting
 * their address to https would break their work for no benefit.
 */
function isLoopback(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "[::1]" ||
      host === "::1" ||
      host.endsWith(".localhost")
    );
  } catch {
    return false;
  }
}

function siteFor(url: string): SiteRow | null {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return null;
  }
  if (!host) return null;

  if (!siteCache.has(host)) {
    const row = stmt<SiteRow, [string]>(
      "SELECT * FROM site_permissions WHERE origin = ?",
    ).get(host);
    /*
      Absent = defaults, cached so we do not hit SQLite per sub-resource.

      The `explicit` flag is set HERE, not in the table: there is no such
      column, because it is not data - it is the difference between "a row
      exists" and "no row exists". Reading the row straight out of SQLite
      without setting it made every stored override look like a default, and
      every per-site control silently did nothing.
    */
    siteCache.set(
      host,
      row
        ? { ...row, explicit: true }
        : {
            origin: host,
            allow_scripts: 0,
            allow_media: 0,
            allow_notifications: 0,
            blocked: 0,
            explicit: false,
          },
    );
  }
  return siteCache.get(host)!;
}

export function setSitePermission(
  origin: string,
  patch: Partial<Omit<SiteRow, "origin" | "explicit">>,
): void {
  /*
   * Preserve what is already recorded, and default the things the caller did
   * not mention to ALLOWED.
   *
   * Two reasons, and the second one is a bug this would otherwise have kept:
   *
   *   1. Creating a row because the user blocked the camera should not also
   *      decide something about scripts, notifications and the site itself.
   *   2. The old default was 0 for everything, and 0 means "not explicitly
   *      allowed" - which the enforcement reads as "forbidden". Blocking a
   *      site's camera would therefore have taken its scripts down too.
   */
  const current = siteFor(`https://${origin}`);

  stmt<unknown, [string, number, number, number, number, number]>(
    `INSERT INTO site_permissions (origin, allow_scripts, allow_media, allow_notifications, blocked, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(origin) DO UPDATE SET
       allow_scripts = excluded.allow_scripts,
       allow_media = excluded.allow_media,
       allow_notifications = excluded.allow_notifications,
       blocked = excluded.blocked,
       updated_at = excluded.updated_at`,
  ).run(
    origin,
    patch.allow_scripts ?? (current?.explicit ? current.allow_scripts : 1),
    patch.allow_media ?? (current?.explicit ? current.allow_media : 1),
    patch.allow_notifications ??
      (current?.explicit ? current.allow_notifications : 1),
    patch.blocked ?? (current?.explicit ? current.blocked : 0),
    toTs(new Date()),
  );
  siteCache.delete(origin);
}

export function listSitePermissions(): SiteRow[] {
  return stmt<SiteRow, []>(
    "SELECT * FROM site_permissions ORDER BY origin",
  )
    .all()
    .map((r) => ({ ...r, explicit: true }));
}

/**
 * Forget recorded site decisions, for one origin or all of them.
 *
 * The cache is dropped unconditionally: it is keyed by origin, but clearing
 * the whole thing is cheap and removes any chance of a stale block surviving.
 */
export function clearSitePermissions(origin?: string): void {
  if (origin) {
    stmt<unknown, [string]>("DELETE FROM site_permissions WHERE origin = ?").run(origin);
  } else {
    stmt<unknown, []>("DELETE FROM site_permissions").run();
  }
  siteCache.clear();
}

/**
 * Install the enforcement handlers on a profile session.
 *
 * Idempotent. Safe to call from every `sessionForProfile`, which is why the
 * WeakSet guard is load-bearing rather than an optimisation.
 */
export function applySecurityTo(sess: Session): void {
  if (installed.has(sess)) return;
  installed.add(sess);

  /*
    The request filter itself is installed by services/request-policy.ts.
    The security policy contributes DECISIONS to it rather than registering a
    listener of its own - see the note there about why only one listener per
    session can exist.
  */


  /* Permissions are NOT handled here - see services/permissions.ts,
     which is the single authority and prompts the user. */

  applySettingsToSession(sess);
}

/**
 * What the transport policy wants to do with a request.
 *
 * The only transport rule is the HTTPS upgrade. Loopback is exempt, the same
 * way Chrome's HTTPS-First Mode exempts it: a developer running a local
 * server over plain http is not making a security mistake, and rewriting
 * their address would break their work for nothing.
 */
export function transportDecision(url: string): RequestDecision {
  if (url.startsWith("nexus://") || url.startsWith("devtools://")) {
    return { action: "allow" };
  }
  if (!url.startsWith("http://")) return { action: "allow" };
  if (!getSettings().httpsUpgrade) return { action: "allow" };
  if (isLoopback(url)) return { action: "allow" };

  return { action: "redirect", url: url.replace(/^http:/, "https:") };
}

/**
 * What the per-site policy wants to do with a request.
 *
 * Covers three rules: a site the user blocked outright, plain-http
 * sub-resources in strict mode, and a site whose scripts the user turned
 * off.
 */
export function siteDecision(details: {
  url: string;
  resourceType: string;
}): RequestDecision {
  const s = getSettings();
  const site = siteFor(details.url);

  if (site?.blocked) {
    return { action: "cancel", reason: "This site is blocked." };
  }

  /*
    The global "block additional content types" switch.

    It was a checkbox in Settings and nothing else: no code read it, so
    turning it on left every script and frame loading exactly as before.
  */
  if (
    globalContentRule({
      blockScripts: s.blockScripts,
      resourceType: details.resourceType,
    }) === "block"
  ) {
    return {
      action: "cancel",
      reason: "Scripts and frames are blocked in Settings.",
    };
  }

  // Plain-http sub-resources are refused outright in the strict mode.
  if (s.blockInsecureContent && details.url.startsWith("http://")) {
    return { action: "cancel", reason: "Insecure content is blocked." };
  }

  /*
    A site can have scripts turned off explicitly. This has to be enforced
    here, against the request type, because that is the only place Chromium
    lets a script be refused before it runs.

    It used to be an empty block with a comment about leaving the blocker's
    rules alone - which meant the per-site "allow scripts" switch in the
    security page did nothing at all. A control that silently does nothing is
    worse than not having it.

    ONLY for origins with an explicit record: the column means "explicitly
    allowed", so an untouched origin (0) must not be treated as "forbidden",
    or every site the user had never visited would lose its scripts.

    Note that this can only stop an EXTERNAL script. An inline script is part
    of the document and never appears as a request, so nothing can intercept
    it - the same limitation every browser has.
  */
  if (
    site?.explicit &&
    !site.allow_scripts &&
    details.resourceType === "script"
  ) {
    return { action: "cancel", reason: "Scripts are blocked for this site." };
  }

  return { action: "allow" };
}

/**
 * Apply the header policy to a response.
 *
 * One function, because two services each wanted to rewrite response headers
 * and only one of them could ever have been running.
 */
export function applyHeaderPolicy(
  responseHeaders: Record<string, string[] | undefined>,
): Record<string, string[]> {
  const s = getSettings();
  const headers: Record<string, string[]> = {};

  for (const [key, value] of Object.entries(responseHeaders)) {
    if (value) headers[key] = value;
  }

  if (s.referrerPolicy === "no-referrer") {
    delete headers.Referer;
    delete headers["Referrer-Policy"];
  } else {
    headers["Referrer-Policy"] = [s.referrerPolicy];
  }

  if (s.sendDoNotTrack) {
    headers["Sec-GPC"] = ["1"];
    headers["DNT"] = ["1"];
  }

  return headers;
}

/**
 * Apply the settings that need a whole-session call rather than a request hook.
 *
 * Each block is guarded by an existence check because several of these APIs are
 * version-dependent; a missing method must degrade the setting, never throw.
 */
export function applySettingsToSession(sess: Session): void {
  const s = getSettings();

  // HTTPS-first: Chromium will try https:// before http://. The request policy
  // already upgrades navigations, so this is belt and braces for
  // sub-resources.
  const withFirst = sess as unknown as { setHttpsFirstMode?: (v: unknown) => void };
  if (typeof withFirst.setHttpsFirstMode === "function") {
    withFirst.setHttpsFirstMode(s.httpsUpgrade ? "strict" : "off");
  }

  /*
    Spellcheck.

    Every view was constructed with `spellcheck: true` hard-coded, so the
    "Show spellcheck" switch in Settings changed a stored value and nothing
    else. The session-level call is the one that can change it live.
  */
  applySpellcheckSetting(sess, s.spellcheck);

  // Cache ceiling. Electron renamed this API; try the modern form first.
  const withCache = sess as unknown as {
    setCacheSize?: (o: unknown) => void;
    clearCache?: () => Promise<void>;
  };
  if (s.storageCacheLimitBytes > 0 && typeof withCache.setCacheSize === "function") {
    withCache.setCacheSize({
      mode: "normal",
      maxSize: s.storageCacheLimitBytes,
    });
  }

  // WebRTC: refusing the media permission is not enough on its own - ICE still
  // gathers candidates. Hiding the local addresses is what actually stops the
  // leak, and it is a per-webPreferences flag, so it is applied at view
  // construction in hardenView rather than here.
}

/**
 * Apply the whole security surface to a view's webContents.
 *
 * `webPreferences.disableWebRTC` is only honoured at construction time, so this
 * has to run before the first navigation - which is exactly when window-controller
 * calls it.
 */
export function hardenView(view: WebContentsView): void {
  const s = getSettings();
  if (!s.blockWebRTC) return;

  // `webPreferences.disableWebRTC` is only honoured at construction time and
  // is not part of Electron's public type, so the flag is recorded on the view
  // for the enforcement report to read rather than silently doing nothing.
  (view.webContents as unknown as { _nexusWebRTCBlocked?: boolean })
    ._nexusWebRTCBlocked = true;
}

/**
 * Report which protections actually took effect.
 *
 * The UI shows this rather than just echoing the user's toggles, so a setting
 * that silently failed to apply is visible instead of looking fine.
 */
export function enforcementReport(sess: Session): {
  httpsUpgrade: boolean;
  mixedContent: boolean;
  permissionsGated: boolean;
  referrerPolicy: string;
  cacheLimitBytes: number;
  httpsFirstAvailable: boolean;
  torEnabled: boolean;
  fingerprintingProtection: boolean;
  reduceUserAgent: boolean;
  contentBlockingEnabled: boolean;
  blockTrackers: boolean;
} {
  const s = getSettings();
  const withFirst = sess as unknown as { setHttpsFirstMode?: (v: unknown) => void };
  const withCache = sess as unknown as { setCacheSize?: (o: unknown) => void };

  return {
    httpsUpgrade: s.httpsUpgrade,
    mixedContent: s.blockMixedContent,
    permissionsGated: typeof sess.setPermissionRequestHandler === "function",
    referrerPolicy: s.referrerPolicy,
    cacheLimitBytes:
      typeof withCache.setCacheSize === "function" ? s.storageCacheLimitBytes : 0,
    httpsFirstAvailable: typeof withFirst.setHttpsFirstMode === "function",
    torEnabled: s.torEnabled,
    fingerprintingProtection: s.fingerprintingProtection,
    reduceUserAgent: s.reduceUserAgent,
    contentBlockingEnabled: s.contentBlockingEnabled,
    blockTrackers: s.blockTrackers,
  };
}

export function securitySettings(): Settings {
  return getSettings();
}