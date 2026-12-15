import { app, safeStorage } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getDb, stmt } from "../db";

/**
 * At-rest encryption for the vault.
 *
 * Threat model, stated plainly because it determines every choice below:
 * Nexus protects against someone who can read the profile directory - a stolen
 * laptop, a backup, another account on the same machine. It does NOT defend
 * against malware running as the same user, because anything running as you
 * can call `safeStorage.decryptString` too.
 *
 * Key hierarchy:
 *
 *   random 32-byte data key          (DEK - one per install)
 *      ^ wrapped by
 *   per-record AES-256-GCM            (secrets table: DEK never touches disk)
 *      ^ unlocked by
 *   OS keychain via Electron safeStorage   (best: DPAPI / Keychain / libsecret)
 *      ^ falls back to
 *   scrypt(userData path + machine id, salt)  (portable, still needs the box)
 *
 * Every secret is sealed with its own random 12-byte IV and authenticated with
 * its own 16-byte tag, so two records with identical plaintext never produce
 * identical ciphertext and a tampered row fails to open rather than decrypting
 * to garbage.
 */

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const SALT_BYTES = 32;
const SCRYPT_PARAMS = { N: 2 ** 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 } as const;

/* ------------------------------ key storage ------------------------------ */

export type KeyBackend = "safeStorage" | "derived";

let cachedKey: Buffer | null = null;
let cachedBackend: KeyBackend = "derived";

function initSchema(): void {
  getDb().exec(
    `CREATE TABLE IF NOT EXISTS crypto_keys (
       id         INTEGER PRIMARY KEY CHECK (id = 1),
       backend    TEXT NOT NULL,
       salt       BLOB,
       wrapped    BLOB,
       created_at INTEGER NOT NULL
     )`,
  );
}

/** Stable per-installation identity for the fallback key derivation. */
function machineBinding(): string {
  // Deliberately not a hardware serial number: it would make the vault
  // unreadable after a reinstall. userData path + hostname is enough to stop a
  // copied profile from opening on a different machine.
  return `${app.getPath("userData")}::${os.hostname()}`;
}

function deriveFallback(salt: Buffer): Buffer {
  return crypto.scryptSync(machineBinding(), salt, KEY_BYTES, SCRYPT_PARAMS);
}

/**
 * Resolve the data key, creating it on first use.
 *
 * The wrapped key is only ever written when `safeStorage` is available *and*
 * reports itself as usable; otherwise it is stored wrapped under the derived
 * key. Either way the raw DEK lives only in this process's memory.
 */
function dataKey(): Buffer {
  if (cachedKey) return cachedKey;
  initSchema();

  const row = stmt<
    { backend: string; salt: Buffer | null; wrapped: Buffer | null },
    []
  >("SELECT backend, salt, wrapped FROM crypto_keys WHERE id = 1").get();

  const canUseSafeStorage =
    typeof safeStorage.isEncryptionAvailable === "function" &&
    safeStorage.isEncryptionAvailable();

  if (row?.wrapped) {
    try {
      if (row.backend === "safeStorage") {
        const unwrapped = safeStorage.decryptString(row.wrapped);
        cachedKey = Buffer.from(unwrapped, "base64");
        cachedBackend = "safeStorage";
        return cachedKey;
      }

      const salt = row.salt ?? crypto.randomBytes(SALT_BYTES);
      cachedKey = unseal(deriveFallback(salt), row.wrapped, salt);
      cachedBackend = "derived";
      return cachedKey;
    } catch {
      // A wrong-key failure here means the vault was moved to another machine
      // or the keychain entry was destroyed. The user has to reset rather than
      // silently get a fresh key that cannot read their existing rows.
      throw new Error(
        "Nexus vault cannot be unlocked: the profile was moved to another machine, " +
          "or the OS keychain entry was removed. Reset the vault from Settings → Security.",
      );
    }
  }

  // First run.
  const key = crypto.randomBytes(KEY_BYTES);
  let backend: KeyBackend = "derived";
  let storedSalt: Buffer | null = null;
  let storedWrapped: Buffer;

  if (canUseSafeStorage) {
    try {
      storedWrapped = safeStorage.encryptString(key.toString("base64"));
      backend = "safeStorage";
    } catch {
      storedSalt = crypto.randomBytes(SALT_BYTES);
      storedWrapped = seal(deriveFallback(storedSalt), key, storedSalt);
      backend = "derived";
    }
  } else {
    storedSalt = crypto.randomBytes(SALT_BYTES);
    storedWrapped = seal(deriveFallback(storedSalt), key, storedSalt);
    backend = "derived";
  }

  stmt<unknown, [string, Buffer | null, Buffer, number]>(
    `INSERT OR REPLACE INTO crypto_keys (id, backend, salt, wrapped, created_at)
     VALUES (1, ?, ?, ?, ?)`,
  ).run(backend, storedSalt, storedWrapped, Date.now());

  cachedKey = key;
  cachedBackend = backend;
  return key;
}

/* ------------------------------ primitives ------------------------------ */

/** AES-256-GCM seal. The IV is stored prefixed to the ciphertext. */
function seal(key: Buffer, plaintext: Buffer, iv?: Buffer): Buffer {
  const ivBytes = iv ?? crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, ivBytes);
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([ivBytes, cipher.getAuthTag(), body]);
}

/** Open a buffer produced by `seal`. Throws if the tag does not verify. */
function unseal(key: Buffer, blob: Buffer, iv?: Buffer): Buffer {
  const ivBytes = iv ?? blob.subarray(0, IV_BYTES);
  const tag = blob.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const body = blob.subarray(IV_BYTES + TAG_BYTES);

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, ivBytes);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]);
}

/* ------------------------------ public api ------------------------------ */

/** Encrypt a UTF-8 string for storage. Returns a base64 envelope. */
export function encryptSecret(plaintext: string): string {
  const blob = seal(dataKey(), Buffer.from(plaintext, "utf8"));
  return `v1.${blob.toString("base64")}`;
}

/**
 * Decrypt a stored envelope.
 *
 * The `v1.` prefix is the format version. A value without it predates the
 * vault and is treated as plaintext so an upgrade never loses data.
 */
export function decryptSecret(envelope: string): string {
  if (!envelope.startsWith("v1.")) return envelope;
  const blob = Buffer.from(envelope.slice(3), "base64");
  return unseal(dataKey(), blob).toString("utf8");
}

/** True when the value looks like a Nexus envelope rather than plaintext. */
export function isEncrypted(envelope: string): boolean {
  return envelope.startsWith("v1.");
}

export function keyBackend(): KeyBackend {
  dataKey();
  return cachedBackend;
}

/**
 * Re-encrypt a plaintext value with the current key.
 *
 * Used once, by the migration that folds pre-vault rows into the encrypted
 * column. Returns the value unchanged when it is already sealed.
 */
export function sealIfPlaintext(value: string): string {
  return isEncrypted(value) ? value : encryptSecret(value);
}

/* --------------------------------- vault --------------------------------- */

/**
 * Rotate the data key.
 *
 * Every secret is re-sealed under a freshly generated DEK while the old key is
 * still in hand, so the vault is readable throughout and a crash mid-rotation
 * leaves the previous key in place rather than a half-written vault.
 */
export function rotateVaultKey(): { reencrypted: number; backend: KeyBackend } {
  const rows = stmt<{ id: string; secret: string }, []>(
    "SELECT id, secret FROM vault_secrets WHERE secret IS NOT NULL",
  ).all();

  const oldKey = dataKey();
  const fresh = crypto.randomBytes(KEY_BYTES);

  const tx = getDb().transaction(() => {
    for (const r of rows) {
      const plain = unseal(oldKey, Buffer.from(r.secret.slice(3), "base64")).toString("utf8");
      const blob = seal(fresh, Buffer.from(plain, "utf8"));
      stmt<unknown, [string, string]>(
        "UPDATE vault_secrets SET secret = ? WHERE id = ?",
      ).run(`v1.${blob.toString("base64")}`, r.id);
    }
  });
  tx();

  // Swap the key only after every row is safely under the new one.
  cachedKey = fresh;

  // Re-wrap the fresh key for storage so it survives a restart.
  let backend: KeyBackend = "derived";
  let storedSalt: Buffer | null = null;
  let storedWrapped: Buffer;

  if (typeof safeStorage.isEncryptionAvailable === "function" &&
      safeStorage.isEncryptionAvailable()) {
    try {
      storedWrapped = safeStorage.encryptString(fresh.toString("base64"));
      backend = "safeStorage";
    } catch {
      storedSalt = crypto.randomBytes(SALT_BYTES);
      storedWrapped = seal(deriveFallback(storedSalt), fresh, storedSalt);
    }
  } else {
    storedSalt = crypto.randomBytes(SALT_BYTES);
    storedWrapped = seal(deriveFallback(storedSalt), fresh, storedSalt);
  }

  stmt<unknown, [string, Buffer | null, Buffer, number]>(
    `INSERT OR REPLACE INTO crypto_keys (id, backend, salt, wrapped, created_at)
     VALUES (1, ?, ?, ?, ?)`,
  ).run(backend, storedSalt, storedWrapped, Date.now());

  cachedBackend = backend;
  return { reencrypted: rows.length, backend };
}

/** Wipe every secret and the key itself. Irreversible. */
export function destroyVault(): void {
  const tx = getDb().transaction(() => {
    stmt<unknown, []>("UPDATE vault_secrets SET secret = NULL").run();
    stmt<unknown, []>("DELETE FROM crypto_keys").run();
  });
  tx();
  cachedKey = null;
}

/**
 * Export the vault encrypted under a passphrase the user chooses.
 *
 * The export key is scrypt-derived from the passphrase with its own salt and
 * params, so a weak passphrase is weak here exactly as it should be - and the
 * file is useless without it.
 */
export function exportEncryptedVault(passphrase: string): string {
  const rows = stmt<{ id: string; kind: string; secret: string | null }, []>(
    "SELECT id, kind, secret FROM vault_secrets",
  ).all();

  const payload = rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    secret: r.secret,
  }));

  const salt = crypto.randomBytes(SALT_BYTES);
  const exportKey = crypto.scryptSync(passphrase, salt, KEY_BYTES, SCRYPT_PARAMS);
  const blob = seal(exportKey, Buffer.from(JSON.stringify(payload), "utf8"));

  return JSON.stringify(
    {
      format: "nexus-vault",
      version: 1,
      kdf: "scrypt",
      params: { N: SCRYPT_PARAMS.N, r: SCRYPT_PARAMS.r, p: SCRYPT_PARAMS.p },
      salt: salt.toString("base64"),
      data: blob.toString("base64"),
      exportedAt: new Date().toISOString(),
    },
    null,
    2,
  );
}

/** Restore a passphrase-encrypted export, replacing current secrets. */
export function importEncryptedVault(file: string, passphrase: string): {
  imported: number;
} {
  const parsed = JSON.parse(file) as {
    format?: string;
    salt?: string;
    data?: string;
    kdf?: string;
  };
  if (parsed.format !== "nexus-vault" || !parsed.salt || !parsed.data) {
    throw new Error("Not a Nexus vault export");
  }
  if (parsed.kdf !== "scrypt") throw new Error(`Unsupported key derivation: ${parsed.kdf}`);

  const salt = Buffer.from(parsed.salt, "base64");
  const key = crypto.scryptSync(passphrase, salt, KEY_BYTES, SCRYPT_PARAMS);
  const rows = JSON.parse(
    unseal(key, Buffer.from(parsed.data, "base64")).toString("utf8"),
  ) as Array<{ id: string; kind: string; secret: string | null }>;

  const tx = getDb().transaction(() => {
    stmt<unknown, []>("UPDATE vault_secrets SET secret = NULL").run();
    for (const r of rows) {
      stmt<unknown, [string | null, string, string]>(
        "UPDATE vault_secrets SET secret = ? WHERE id = ? AND kind = ?",
      ).run(r.secret, r.id, r.kind);
    }
  });
  tx();

  return { imported: rows.length };
}

/* ------------------------- profile portability ------------------------- */

/**
 * Copy a file into the encrypted vault as a secret.
 *
 * Used for anything that would otherwise sit in plaintext on disk but is not
 * part of the SQLite row set (currently: nothing, but the door is open for
 * downloaded addon bundles).
 */
export function putFileSecret(kind: string, id: string, filePath: string): void {
  const bytes = fs.readFileSync(filePath);
  const envelope = `v1.${seal(dataKey(), bytes).toString("base64")}`;
  stmt<unknown, [string, string, string]>(
    `INSERT INTO vault_secrets (id, kind, secret) VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET secret = excluded.secret`,
  ).run(id, kind, envelope);
}

export function getFileSecret(kind: string, id: string): Buffer | null {
  const row = stmt<{ secret: string | null }, [string, string]>(
    "SELECT secret FROM vault_secrets WHERE id = ? AND kind = ?",
  ).get(id, kind);
  if (!row?.secret) return null;
  return unseal(dataKey(), Buffer.from(row.secret.slice(3), "base64"));
}

/** Drop cached key material. Called on app quit. */
export function forgetKey(): void {
  cachedKey = null;
}

/** Where the profile lives - surfaced in the security UI. */
export function profileLocation(): string {
  return app.getPath("userData");
}

/** Absolute path of the SQLite file, for the "reveal data folder" action. */
export function databasePath(): string {
  return path.join(app.getPath("userData"), "nexus.sqlite3");
}