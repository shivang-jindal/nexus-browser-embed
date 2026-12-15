// Privacy leak detection.
//
// Nexus watches for moments when sensitive data could leave the browser's
// control - a credential being decrypted and sent to the renderer, an
// autofill writing a password into a page, a URL containing a token or PII
// being written to disk, or a secure-origin page being loaded over plain
// HTTP. When one is detected and `privacyNotificationsEnabled` is on, a
// `privacy:leak` event is emitted so the chrome can show a pop-up.
//
// Nothing here blocks any action - it is a notifier, not a guard. The user
// decides what to do with the information.

import { emit } from "../ipc-registry";
import { getSettings } from "../bootstrap";

/* ================================================================== *
 * Sensitive URL patterns.
 *
 * A URL that contains a session token, API key, password reset token, or
 * other PII in its query string or fragment is sensitive. Writing it to
 * history, session, or the request log is a potential leak.
 * ================================================================== */

const SENSITIVE_URL_PATTERNS = [
  /[?&](token|access_token|code|verifier|secret|api[_-]?key|password|passwd|pwd|session|sid|auth|reset|confirm)=[^&]+/i,
  /[?&](email|username|user|login|firstname|lastname|firstname|ssn|phone|cc|card)=[^&]+/i,
];

function hasSensitiveQuery(url: string): boolean {
  try {
    const u = new URL(url);
    for (const pat of SENSITIVE_URL_PATTERNS) {
      if (pat.test(u.search) || pat.test(u.hash)) return true;
    }
  } catch {
    /* not a URL we can parse - treat as non-sensitive */
  }
  return false;
}

/* ================================================================== *
 * Leak records.
 * ================================================================== */

export type PrivacyLeak = {
  kind: "credential-revealed" | "credential-filled" | "sensitive-url" | "insecure-connection";
  origin: string;
  detail: string;
  at: number;
};

/* ================================================================== *
 * Detection hooks.
 *
 * Each hook is called from the corresponding service/handler when the
 * relevant action happens. They check the setting and emit if needed.
 * ================================================================== */

let enabled = true;

/** Read the current setting on first use, then re-check each time. */
function isEnabled(): boolean {
  try {
    const s = getSettings();
    enabled = Boolean(s.privacyNotificationsEnabled);
  } catch {
    /* settings not ready yet - default to on */
  }
  return enabled;
}

function leak(kind: PrivacyLeak["kind"], origin: string, detail: string): void {
  if (!isEnabled()) return;
  emit("privacy:leak", {
    kind,
    origin,
    detail,
    at: Date.now(),
  });
}

/** Called when vault:reveal decrypts a password for the renderer. */
export function onCredentialRevealed(origin: string): void {
  leak(
    "credential-revealed",
    origin,
    "A stored password was decrypted and sent to this page.",
  );
}

/** Called when autofill writes a credential into a page's form fields. */
export function onCredentialFilled(origin: string): void {
  leak(
    "credential-filled",
    origin,
    "A saved credential was filled into a form on this page.",
  );
}

/** Called when a URL with sensitive query data is written to disk. */
export function onSensitiveUrl(url: string): void {
  if (!hasSensitiveQuery(url)) return;
  try {
    const u = new URL(url);
    leak("sensitive-url", u.hostname, `A URL containing sensitive data was stored: ${u.origin}${u.pathname}`);
  } catch {
    leak("sensitive-url", url, "A URL containing sensitive data was stored.");
  }
}

/** Called when a page that previously used HTTPS is loaded over plain HTTP. */
export function onInsecureConnection(url: string): void {
  try {
    const u = new URL(url);
    leak("insecure-connection", u.hostname, `A secure-origin site was loaded over plain HTTP: ${url}`);
  } catch {
    leak("insecure-connection", url, "A site was loaded over an insecure connection.");
  }
}
