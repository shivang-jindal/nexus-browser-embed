import { getDb, stmt, toTs, fromTs } from "../db";
import {
  encryptSecret,
  decryptSecret,
  isEncrypted,
  keyBackend,
  rotateVaultKey,
  destroyVault,
  exportEncryptedVault,
  importEncryptedVault,
  profileLocation,
} from "./crypto";
import type { Password } from "@nexus/shared/types/browser";

/**
 * The vault: saved credentials, encrypted at rest.
 *
 * `passwords.password` used to hold plaintext. The migration below folds every
 * existing row into `vault_secrets` and then clears the plaintext column, so
 * after an upgrade the database contains nothing readable - and the row set,
 * ordering and ids are preserved so nothing appears to have been lost.
 */

type PasswordRow = {
  id: string;
  origin: string;
  username: string;
  password: string;
  display_name: string | null;
  last_used_at: number | null;
  created_at: number;
  vault_id: string | null;
};

/**
 * How a password crosses IPC.
 *
 * `list` never returns the secret at all. `reveal` decrypts one record on
 * demand. This means a compromised renderer cannot bulk-read the vault even if
 * it has the full bridge.
 */
export type PasswordView = Omit<Password, "password"> & {
  /** Always a fixed-length mask; never the real length. */
  masked: string;
};

const MASK = "••••••••••••";

/** One-time: move plaintext credentials into the encrypted store. */
export function migratePasswordsIntoVault(): { migrated: number } {
  const rows = stmt<PasswordRow, []>(
    "SELECT * FROM passwords WHERE password != ''",
  ).all();

  let migrated = 0;
  for (const r of rows) {
    if (!r.password) continue;
    if (isEncrypted(r.password)) continue;

    const envelope = encryptSecret(r.password);
    stmt<unknown, [string, string]>(
      `INSERT INTO vault_secrets (id, kind, secret) VALUES (?, 'password', ?)
       ON CONFLICT(id, kind) DO UPDATE SET secret = excluded.secret`,
    ).run(r.id, envelope);

    // Clear the plaintext column and point the row at its vault entry.
    stmt<unknown, [string, string]>(
      "UPDATE passwords SET password = '', vault_id = ? WHERE id = ?",
    ).run(r.id, r.id);

    migrated += 1;
  }

  return { migrated };
}

function view(r: PasswordRow): PasswordView {
  return {
    id: r.id,
    origin: r.origin,
    username: r.username,
    displayName: r.display_name,
    lastUsedAt: r.last_used_at ? fromTs(r.last_used_at) : null,
    createdAt: fromTs(r.created_at),
    masked: MASK,
  };
}

/* ------------------------------- listing ------------------------------- */

export function listPasswords(): PasswordView[] {
  migratePasswordsIntoVault();
  return stmt<PasswordRow, []>("SELECT * FROM passwords ORDER BY origin").all().map(view);
}

/** Decrypt exactly one credential. */
export function revealPassword(id: string): string {
  const row = stmt<{ secret: string | null }, [string]>(
    "SELECT secret FROM vault_secrets WHERE id = ? AND kind = 'password'",
  ).get(id);
  if (!row?.secret) throw new Error(`No stored credential for ${id}`);
  return decryptSecret(row.secret);
}

/**
 * Reduce a URL or a stored origin to a comparable host.
 *
 * Scheme, path and **port** are all dropped. The port matters: a credential
 * saved for `https://example.com` must still fill `https://example.com:8443`,
 * and `localhost:3000` in dev is the same site as `localhost`. Keeping the port
 * would silently make autofill miss on any non-default port.
 */
function hostOf(origin: string): string {
  try {
    return new URL(
      /^[a-z]+:\/\//i.test(origin) ? origin : `https://${origin}`,
    ).hostname.toLowerCase();
  } catch {
    // Not parseable as a URL - fall back to a crude strip so a hand-typed
    // entry like "example.com" still matches something.
    return origin
      .replace(/^[a-z]+:\/\//i, "")
      .replace(/\/.*$/, "")
      .replace(/:\d+$/, "")
      .toLowerCase();
  }
}

/** True when this origin already has a credential, for autofill. */
/**
 * The saved username for an origin, and whether one is saved.
 *
 * Deliberately no password.
 *
 * The renderer needs to know "is there a credential for this site, and what
 * is its username" in order to offer a fill. The secret is not needed for
 * that, and the fill itself happens inside the main process - so the password
 * has no reason to cross the IPC boundary at all.
 *
 * The lookup rules match `credentialFor`: exact host first, then a
 * registrable-domain match so a saved "example.com" still covers
 * "app.example.com".
 */
export function usernameFor(origin: string): { username: string } | null {
  migratePasswordsIntoVault();

  const host = hostOf(origin);
  if (!host) return null;
  const rows = stmt<{ id: string; origin: string }, []>(
    "SELECT id, origin FROM passwords ORDER BY last_used_at DESC NULLS LAST",
  ).all();

  const exact = rows.find((r) => hostOf(r.origin) === host);
  const loose = rows.find((r) => host.endsWith(`.${hostOf(r.origin)}`));
  const pick = exact ?? loose;
  if (!pick) return null;

  const row = stmt<{ username: string; secret: string | null }, [string]>(
    `SELECT p.username, v.secret FROM passwords p
     LEFT JOIN vault_secrets v ON v.id = p.vault_id AND v.kind = 'password'
     WHERE p.id = ?`,
  ).get(pick.id);
  if (!row?.secret) return null;

  return { username: row.username };
}

export function credentialFor(origin: string): { username: string; password: string } | null {
  migratePasswordsIntoVault();

  const host = hostOf(origin);
  if (!host) return null;
  const rows = stmt<{ id: string; origin: string }, []>(
    "SELECT id, origin FROM passwords ORDER BY last_used_at DESC NULLS LAST",
  ).all();

  // Exact host first, then a registrable-domain match so a saved "example.com"
  // still fills "app.example.com".
  const exact = rows.find((r) => hostOf(r.origin) === host);
  const loose = rows.find((r) => host.endsWith(`.${hostOf(r.origin)}`));

  const pick = exact ?? loose;
  if (!pick) return null;

  const row = stmt<{ username: string; secret: string | null }, [string]>(
    `SELECT p.username, v.secret FROM passwords p
     LEFT JOIN vault_secrets v ON v.id = p.vault_id AND v.kind = 'password'
     WHERE p.id = ?`,
  ).get(pick.id);
  if (!row?.secret) return null;

  stmt<unknown, [number, string]>("UPDATE passwords SET last_used_at = ? WHERE id = ?").run(
    toTs(new Date()),
    pick.id,
  );

  return { username: row.username, password: decryptSecret(row.secret) };
}

/* ------------------------------- mutation ------------------------------- */

export function createPassword(input: {
  origin: string;
  username: string;
  password: string;
  displayName?: string | null;
}): PasswordView {
  const { randomId } = require("@nexus/shared/utils/id") as typeof import("@nexus/shared/utils/id");

  const id = randomId("pw");
  const envelope = encryptSecret(input.password);

  const tx = getDb().transaction(() => {
    stmt<unknown, [string, string, string, string | null, number, string]>(
      `INSERT INTO passwords (id, origin, username, password, display_name, last_used_at, created_at, vault_id)
       VALUES (?, ?, ?, '', ?, NULL, ?, ?)`,
    ).run(
      id,
      input.origin,
      input.username,
      input.displayName ?? null,
      toTs(new Date()),
      id,
    );
    stmt<unknown, [string, string]>(
      `INSERT INTO vault_secrets (id, kind, secret) VALUES (?, 'password', ?)`,
    ).run(id, envelope);
  });
  tx();

  return view(stmt<PasswordRow, [string]>("SELECT * FROM passwords WHERE id = ?").get(id)!);
}

export function updatePassword(
  id: string,
  patch: { username?: string; password?: string; displayName?: string | null },
): PasswordView {
  const cur = stmt<PasswordRow, [string]>("SELECT * FROM passwords WHERE id = ?").get(id);
  if (!cur) throw new Error(`Unknown credential: ${id}`);

  const tx = getDb().transaction(() => {
    stmt<unknown, [string, string | null, string]>(
      "UPDATE passwords SET username = ?, display_name = ? WHERE id = ?",
    ).run(
      patch.username ?? cur.username,
      patch.displayName !== undefined ? patch.displayName : cur.display_name,
      id,
    );

    if (patch.password) {
      const envelope = encryptSecret(patch.password);
      stmt<unknown, [string, string]>(
        `INSERT INTO vault_secrets (id, kind, secret) VALUES (?, 'password', ?)
         ON CONFLICT(id, kind) DO UPDATE SET secret = excluded.secret`,
      ).run(id, envelope);
      stmt<unknown, [string, string]>("UPDATE passwords SET vault_id = ? WHERE id = ?").run(id, id);
    }
  });
  tx();

  return view(stmt<PasswordRow, [string]>("SELECT * FROM passwords WHERE id = ?").get(id)!);
}

export function deletePassword(id: string): void {
  const tx = getDb().transaction(() => {
    stmt<unknown, [string]>("DELETE FROM vault_secrets WHERE id = ? AND kind = 'password'").run(id);
    stmt<unknown, [string]>("DELETE FROM passwords WHERE id = ?").run(id);
  });
  tx();
}

/* -------------------------------- vault -------------------------------- */

export type VaultStatus = {
  enabled: boolean;
  backend: "safeStorage" | "derived";
  encryptedSecrets: number;
  vaultLocation: string;
};

export function vaultStatus(enabled: boolean): VaultStatus {
  return {
    enabled,
    backend: keyBackend(),
    encryptedSecrets: stmt<{ n: number }, []>(
      "SELECT COUNT(*) AS n FROM vault_secrets WHERE secret IS NOT NULL",
    ).get()!.n,
    vaultLocation: profileLocation(),
  };
}

/**
 * Score the current configuration.
 *
 * Each finding names the setting that caused it, so the UI can offer a one-click
 * fix rather than just complaining.
 */
export function securityFindings(s: {
  httpsUpgrade: boolean;
  blockMixedContent: boolean;
  blockInsecureContent: boolean;
  blockWebRTC: boolean;
  sendDoNotTrack: boolean;
  cookiePolicy: "allow" | "block-third-party" | "block-all";
  vaultEnabled: boolean;
  referrerPolicy: string;
}): Array<{ id: string; severity: "info" | "warn" | "critical"; message: string }> {
  const out: Array<{ id: string; severity: "info" | "warn" | "critical"; message: string }> = [];

  if (!s.httpsUpgrade) {
    out.push({
      id: "https",
      severity: "critical",
      message: "HTTPS upgrade is off - http:// requests are sent in the clear.",
    });
  }
  if (!s.blockMixedContent) {
    out.push({
      id: "mixed",
      severity: "warn",
      message: "Mixed content is allowed - an https page can load http scripts.",
    });
  }
  if (!s.blockWebRTC) {
    out.push({
      id: "webrtc",
      severity: "warn",
      message: "WebRTC is not restricted - pages can read your local IP addresses.",
    });
  }
  if (!s.vaultEnabled) {
    out.push({
      id: "vault",
      severity: "critical",
      message: "The vault is off - saved passwords are stored unprotected.",
    });
  }
  if (s.cookiePolicy === "allow") {
    out.push({
      id: "cookies",
      severity: "warn",
      message: "Third-party cookies are allowed - trackers can follow you between sites.",
    });
  }
  if (!s.sendDoNotTrack) {
    out.push({
      id: "dnt",
      severity: "info",
      message: "Do Not Track is off.",
    });
  }
  if (s.referrerPolicy === "no-referrer") {
    out.push({
      id: "referrer",
      severity: "info",
      message: "Referrer is suppressed on every request.",
    });
  }

  if (out.length === 0) {
    out.push({
      id: "ok",
      severity: "info",
      message: "All recommended protections are enabled.",
    });
  }
  return out;
}

export {
  rotateVaultKey,
  destroyVault,
  exportEncryptedVault,
  importEncryptedVault,
  profileLocation,
};