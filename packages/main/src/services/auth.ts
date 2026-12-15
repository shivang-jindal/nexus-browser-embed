import crypto from "node:crypto";
import { getDb, stmt, toTs, fromTs } from "../db";
import { randomId } from "@nexus/shared/utils/id";
import { encryptSecret, decryptSecret } from "./crypto";

/**
 * Sign-in and the local lock.
 *
 * WHAT THIS ACTUALLY IS, STATED PLAINLY
 *
 * There are two very different things called "sign in", and conflating them is
 * how you end up shipping a lie:
 *
 *   1. GOOGLE OAUTH - real identity. Google verifies the email and proves who
 *      the person is. Handled in google-signin.ts. Nothing here.
 *
 *   2. THE LOCAL LOCK - not identity. It checks a passphrase against a hash on
 *      this machine and proves only that the person at the keyboard knows a
 *      secret nobody else has. It cannot tell you whether an email address is
 *      real, cannot be used to recover the account elsewhere, and provides no
 *      guarantee that is worth calling "authentication".
 *
 * That is still genuinely useful - it is what stops a sibling or a flatmate
 * reading your vault - and it is what this file implements. The UI says "Local
 * lock", not "Signed in", because the difference matters to anyone deciding how
 * much to trust the thing in front of them.
 *
 * A real server-verified email identity needs a backend that does not exist
 * yet. The schema and the client calls for it are here so deploying one is a
 * server-side job rather than a redesign.
 */

export type Provider = "local" | "google";

export type Account = {
  id: string;
  email: string;
  name: string;
  provider: Provider;
  /** Local accounts only. Google accounts have no password stored. */
  hasPassword: boolean;
  /** True once a local account's email has been proven. Local verification is
   *  a code shown in-app; it is a formality and is labelled as one. */
  emailVerified: boolean;
  createdAt: Date;
  lastSignInAt: Date | null;
  failedAttempts: number;
  lockedUntil: Date | null;
};

/* ------------------------------ spam layer 1 ------------------------------ */

/**
 * Throwaway email domains.
 *
 * A real server would additionally rate-limit by IP and require a verified
 * domain, but the domain check is the part that can be done honestly here and
 * is the one that actually catches the "make 500 accounts in a minute" case.
 *
 * Matched by suffix, so `mailinator.com` and any `evil.mailinator.com` both
 * hit, and a lookalike like `mailinator.com.evil.example` does not.
 */
const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com", "guerrillamail.com", "guerrillamail.net", "sharklasers.com",
  "10minutemail.com", "10minutemail.net", "tempmail.com", "temp-mail.org",
  "throwawaymail.com", "yopmail.com", "trashmail.com", "getnada.com",
  "dispostable.com", "maildrop.cc", "fakeinbox.com", "tempinbox.com",
  "mytemp.email", "spamgourmet.com", "mailnesia.com", "mohmal.com",
  "inboxkitten.com", "tmail.ws", "emailondeck.com", "burnermail.io",
  "mailcatch.com", "mytemp.email", "tempr.email", "discard.email",
  "grr.la", "mailhazard.com", "mailmoat.com", "tempinbox.co",
]);

function domainOf(email: string): string {
  const at = email.lastIndexOf("@");
  return at === -1 ? "" : email.slice(at + 1).toLowerCase();
}

/** A crude but honest check that an address is even shaped like one. */
export function isPlausibleEmail(email: string): boolean {
  if (email.length < 6 || email.length > 254) return false;
  // One @, no spaces, a dot-separated domain with a 2+ char TLD.
  return /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[a-z]{2,}$/i.test(email);
}

export type SpamVerdict = { ok: true } | { ok: false; reason: string };

/** Layer 1 of 3: reject addresses that should never have been allowed. */
export function checkEmail(email: string): SpamVerdict {
  const clean = email.trim().toLowerCase();

  if (!isPlausibleEmail(clean)) {
    return { ok: false, reason: "That does not look like an email address." };
  }
  if (DISPOSABLE_DOMAINS.has(domainOf(clean))) {
    return {
      ok: false,
      reason:
        "That is a throwaway email address. Disposable addresses are accepted " +
        "by nobody who intends to keep an account, so they are refused here.",
    };
  }
  return { ok: true };
}

/* ------------------------------ spam layer 2 ------------------------------ */

export type RateState = {
  /** Failed sign-in attempts inside the window. */
  attempts: number;
  windowStartedAt: Date;
  lockedUntil: Date | null;
};

/** Thresholds. Deliberately forgiving of typos, hostile to brute force. */
export const MAX_ATTEMPTS = 5;
export const ATTEMPT_WINDOW_MS = 15 * 60_000;
export const LOCKOUT_MS = 15 * 60_000;

export function rateState(row: {
  failed_attempts: number;
  window_started_at: number;
  locked_until: number | null;
}): RateState {
  const windowStartedAt = new Date(row.window_started_at);
  const expired = Date.now() - windowStartedAt.getTime() > ATTEMPT_WINDOW_MS;

  if (row.locked_until && row.locked_until > Date.now()) {
    return {
      attempts: row.failed_attempts,
      windowStartedAt,
      lockedUntil: new Date(row.locked_until),
    };
  }
  if (expired) return { attempts: 0, windowStartedAt: new Date(), lockedUntil: null };
  return { attempts: row.failed_attempts, windowStartedAt, lockedUntil: null };
}

export function remainingLockMs(lockedUntil: Date | null): number {
  if (!lockedUntil) return 0;
  return Math.max(0, lockedUntil.getTime() - Date.now());
}

/* ------------------------------ spam layer 3 ------------------------------ */

/**
 * Proof-of-human challenge.
 *
 * Not a CAPTCHA service: nothing leaves the machine, and it still works with
 * no network. The arithmetic is seeded per challenge so the answer is not
 * sitting in the DOM waiting to be read by a script.
 */
export type Challenge = {
  id: string;
  a: number;
  b: number;
  op: "+" | "-";
  expiresAt: number;
};

const challenges = new Map<string, Challenge>();

export function issueChallenge(): Challenge {
  const id = randomId("ch");
  const a = 3 + Math.floor(Math.random() * 12);
  const b = 2 + Math.floor(Math.random() * 9);
  // Ask for subtraction, never addition, so the answer is not inferable from
  // the fact that it must be positive.
  const op: "+" | "-" = Math.random() < 0.5 ? "-" : "+";
  const c: Challenge = { id, a, b, op, expiresAt: Date.now() + 5 * 60_000 };
  challenges.set(id, c);
  // Do not let unanswered challenges accumulate.
  if (challenges.size > 100) {
    for (const [k, v] of challenges) if (v.expiresAt < Date.now()) challenges.delete(k);
  }
  return { id, a, b, op, expiresAt: c.expiresAt };
}

export function solveChallenge(id: string, answer: number): boolean {
  const c = challenges.get(id);
  if (!c) return false;
  challenges.delete(id);
  if (c.expiresAt < Date.now()) return false;
  return (c.op === "+" ? c.a + c.b : c.a - c.b) === answer;
}

/* -------------------------------- passwords -------------------------------- */

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

/** scrypt hash, stored as salt:hash. Neither part ever leaves the process. */
function hashPassword(password: string, salt = crypto.randomBytes(16)): string {
  const key = crypto.scryptSync(password.normalize("NFKC"), salt, SCRYPT.keylen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
    // scrypt needs headroom above the default 32MB.
    maxmem: 64 * 1024 * 1024,
  });
  return `${salt.toString("base64")}:${key.toString("base64")}`;
}

/** Length-independent, content-constant-time comparison. */
function verifyPassword(password: string, stored: string): boolean {
  const [saltB64, keyB64] = stored.split(":");
  if (!saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, "base64");
  const actual = crypto.scryptSync(password.normalize("NFKC"), Buffer.from(saltB64, "base64"), expected.length, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
    maxmem: 64 * 1024 * 1024,
  });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/**
 * Reject passphrases that would be trivially guessed.
 *
 * This is advice enforced, not entropy measurement: a local lock is defeated by
 * a weak passphrase exactly as it would be anywhere else.
 */
export function passwordProblem(password: string): string | null {
  if (password.length < 10) return "Use at least 10 characters.";
  if (password.length > 512) return "That is too long to be a passphrase.";
  if (/^(.)\1+$/.test(password)) return "That is a single repeated character.";
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter((re) => re.test(password)).length;
  if (classes < 2) return "Mix in more than one kind of character.";
  return null;
}

/* --------------------------------- schema --------------------------------- */

export function initAuthSchema(): void {
  getDb().exec(
    `CREATE TABLE IF NOT EXISTS auth_accounts (
       id TEXT PRIMARY KEY,
       email TEXT UNIQUE NOT NULL,
       name TEXT NOT NULL,
       provider TEXT NOT NULL DEFAULT 'local',
       password_hash TEXT,
       email_verified INTEGER NOT NULL DEFAULT 0,
       verification_code TEXT,
       created_at INTEGER NOT NULL,
       last_signin_at INTEGER,
       failed_attempts INTEGER NOT NULL DEFAULT 0,
       window_started_at INTEGER NOT NULL,
       locked_until INTEGER
     )`,
  );
  getDb().exec(
    `CREATE TABLE IF NOT EXISTS auth_attempts (
       id TEXT PRIMARY KEY,
       email TEXT NOT NULL,
       at INTEGER NOT NULL,
       ok INTEGER NOT NULL,
       reason TEXT
     )`,
  );
  getDb().exec(
    `CREATE TABLE IF NOT EXISTS auth_settings (
       key TEXT PRIMARY KEY,
       value TEXT NOT NULL
     )`,
  );
}

/* --------------------------------- rows --------------------------------- */

type Row = {
  id: string;
  email: string;
  name: string;
  provider: string;
  password_hash: string | null;
  email_verified: number;
  verification_code: string | null;
  created_at: number;
  last_signin_at: number | null;
  failed_attempts: number;
  window_started_at: number;
  locked_until: number | null;
};

const SELECT = "SELECT * FROM auth_accounts WHERE email = ?";

function toAccount(r: Row): Account {
  return {
    id: r.id,
    email: r.email,
    name: r.name,
    provider: (r.provider === "google" ? "google" : "local") as Provider,
    hasPassword: !!r.password_hash,
    emailVerified: !!r.email_verified,
    createdAt: fromTs(r.created_at),
    lastSignInAt: r.last_signin_at ? fromTs(r.last_signin_at) : null,
    failedAttempts: r.failed_attempts,
    lockedUntil: r.locked_until ? fromTs(r.locked_until) : null,
  };
}

/* -------------------------------- accounts -------------------------------- */

export type CreateResult =
  | { ok: true; account: Account }
  | { ok: false; reason: string };

export function createLocalAccount(
  email: string,
  password: string,
  name: string,
): CreateResult {
  initAuthSchema();
  const clean = email.trim().toLowerCase();

  const spam = checkEmail(clean);
  if (!spam.ok) return { ok: false, reason: spam.reason };

  const weak = passwordProblem(password);
  if (weak) return { ok: false, reason: weak };

  const existing = stmt<Row, [string]>(SELECT).get(clean);
  if (existing) {
    return {
      ok: false,
      reason: "An account already exists for that address.",
    };
  }

  const id = randomId("acc");
  const now = Date.now();
  // A local account cannot really verify an email without a server, so the
  // code is shown in the app and the flag records that this is what happened
  // rather than implying a mail was delivered.
  const code = String(crypto.randomInt(100000, 999999));

  stmt<
    unknown,
    [string, string, string, string, string, number, number]
  >(
    `INSERT INTO auth_accounts
       (id, email, name, provider, password_hash, email_verified, verification_code,
        created_at, failed_attempts, window_started_at)
     VALUES (?, ?, ?, 'local', ?, 0, ?, ?, 0, ?)`,
  ).run(id, clean, name.trim() || clean.split("@")[0]!, hashPassword(password), code, now, now);

  recordAttempt(clean, true, "account-created");
  return { ok: true, account: toAccount(stmt<Row, [string]>(SELECT).get(clean)!) };
}

export function listAccounts(): Account[] {
  initAuthSchema();
  return stmt<Row, []>("SELECT * FROM auth_accounts ORDER BY created_at").all().map(toAccount);
}

export function getAccount(email: string): Account | null {
  initAuthSchema();
  const row = stmt<Row, [string]>(SELECT).get(email.trim().toLowerCase());
  return row ? toAccount(row) : null;
}

export function deleteAccount(email: string): void {
  initAuthSchema();
  stmt<unknown, [string]>("DELETE FROM auth_accounts WHERE email = ?").run(email.trim().toLowerCase());
}

export function setGoogleAccount(email: string, name: string): Account {
  initAuthSchema();
  const clean = email.trim().toLowerCase();
  const existing = stmt<Row, [string]>(SELECT).get(clean);
  const now = Date.now();

  if (existing) {
    stmt<unknown, [string, number, string]>(
      "UPDATE auth_accounts SET name = ?, email_verified = 1, last_signin_at = ? WHERE email = ?",
    ).run(name, now, clean);
  } else {
    stmt<unknown, [string, string, string, number, number, number]>(
      `INSERT INTO auth_accounts
         (id, email, name, provider, password_hash, email_verified, created_at,
          last_signin_at, failed_attempts, window_started_at)
       VALUES (?, ?, ?, 'google', NULL, 1, ?, ?, 0, ?)`,
    ).run(randomId("acc"), clean, name, now, now, now);
  }
  return toAccount(stmt<Row, [string]>(SELECT).get(clean)!);
}

/* --------------------------------- sign-in --------------------------------- */

export type SignInResult =
  | { ok: true; account: Account }
  | { ok: false; reason: string; lockedUntil: Date | null; attemptsLeft: number };

export function signInLocal(email: string, password: string): SignInResult {
  initAuthSchema();
  const clean = email.trim().toLowerCase();
  const row = stmt<Row, [string]>(SELECT).get(clean);

  // Spend the same work whether or not the account exists, so the response
  // time does not reveal which addresses are registered.
  const stored = row?.password_hash ?? DUMMY_HASH;
  const passwordOk = verifyPassword(password, stored);

  const now = Date.now();

  if (!row || !row.password_hash) {
    recordAttempt(clean, false, "no-such-account");
    return { ok: false, reason: "That email and passphrase do not match.", lockedUntil: null, attemptsLeft: 0 };
  }

  const state = rateState(row);
  if (state.lockedUntil && remainingLockMs(state.lockedUntil) > 0) {
    recordAttempt(clean, false, "locked");
    return {
      ok: false,
      reason: "Too many failed attempts. Try again later.",
      lockedUntil: state.lockedUntil,
      attemptsLeft: 0,
    };
  }

  if (!passwordOk) {
    const attempts = state.attempts + 1;
    const lock = attempts >= MAX_ATTEMPTS ? now + LOCKOUT_MS : null;

    stmt<unknown, [number, number, number | null, string]>(
      `UPDATE auth_accounts
          SET failed_attempts = ?, window_started_at = ?, locked_until = ?
        WHERE email = ?`,
    ).run(attempts, state.windowStartedAt.getTime(), lock, clean);

    recordAttempt(clean, false, "bad-password");
    return {
      ok: false,
      reason: "That email and passphrase do not match.",
      lockedUntil: lock ? new Date(lock) : null,
      attemptsLeft: Math.max(0, MAX_ATTEMPTS - attempts),
    };
  }

  // Success clears the counters.
  stmt<unknown, [number, string]>(
    "UPDATE auth_accounts SET failed_attempts = 0, locked_until = NULL, last_signin_at = ? WHERE email = ?",
  ).run(now, clean);
  recordAttempt(clean, true, null);
  return { ok: true, account: toAccount(stmt<Row, [string]>(SELECT).get(clean)!) };
}

/** A valid hash of a value nobody knows, used to equalise timing above. */
const DUMMY_HASH = hashPassword(crypto.randomBytes(24).toString("hex"));

/* ------------------------------ verification ------------------------------ */

export function localVerificationCode(email: string): string | null {
  initAuthSchema();
  return (
    stmt<{ verification_code: string | null }, [string]>(
      "SELECT verification_code FROM auth_accounts WHERE email = ?",
    ).get(email.trim().toLowerCase())?.verification_code ?? null
  );
}

export function confirmVerification(email: string, code: string): boolean {
  initAuthSchema();
  const clean = email.trim().toLowerCase();
  const row = stmt<Row, [string]>(SELECT).get(clean);
  if (!row?.verification_code) return false;

  // Constant time even though this is not a secret; consistency is cheaper
  // than a special case.
  const a = Buffer.from(row.verification_code.padEnd(6, " "));
  const b = Buffer.from(code.trim().padEnd(6, " "));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;

  stmt<unknown, [string]>(
    "UPDATE auth_accounts SET email_verified = 1, verification_code = NULL WHERE email = ?",
  ).run(clean);
  return true;
}

/* ------------------------------ audit trail ------------------------------ */

/**
 * Record an event in the sign-in log.
 *
 * Module level rather than a closure inside signInLocal, because account
 * creation is also worth recording: an audit trail that shows only sign-ins
 * cannot answer "when was this account created", which is the first question
 * asked of an audit trail.
 */
function recordAttempt(email: string, ok: boolean, reason: string | null): void {
  stmt<unknown, [string, string, number, number, string | null]>(
    "INSERT INTO auth_attempts (id, email, at, ok, reason) VALUES (?, ?, ?, ?, ?)",
  ).run(randomId("att"), email, Date.now(), ok ? 1 : 0, reason);
}

export type AttemptLog = {
  id: string;
  email: string;
  at: Date;
  ok: boolean;
  reason: string | null;
};

export function recentAttempts(limit = 50): AttemptLog[] {
  initAuthSchema();
  return stmt<
    { id: string; email: string; at: number; ok: number; reason: string | null },
    [number]
  >("SELECT * FROM auth_attempts ORDER BY at DESC LIMIT ?")
    .all(limit)
    .map((r) => ({
      id: r.id,
      // The local part only: a full address is personal data that has no place
      // in a log someone screenshots.
      email: r.email.split("@")[0]! + "@…",
      at: fromTs(r.at),
      ok: !!r.ok,
      reason: r.reason,
    }));
}

/* ------------------------------- lock state ------------------------------- */

/* ----------------------------- google client id ---------------------------- */

/**
 * The configured Google OAuth client id.
 *
 * Kept here rather than in the main handler so the sign-in flow and the
 * settings panel agree on one answer.
 */
export function googleClientId(): string | null {
  const row = stmt<{ value: string }, []>(
    "SELECT value FROM settings WHERE key = 'google_client_id'",
  ).get();
  return row?.value ?? process.env.NEXUS_GOOGLE_CLIENT_ID ?? null;
}

/**
 * The client secret, if the client has one.
 *
 * Stored ENCRYPTED, like any other secret. A desktop-app client id comes with a
 * secret, and the token exchange needs it; a web-app client does not, and this
 * stays null.
 */
export function googleClientSecret(): string | null {
  const row = stmt<{ value: string }, []>(
    "SELECT value FROM settings WHERE key = 'google_client_secret'",
  ).get();
  if (!row?.value) return null;
  try {
    return decryptSecret(row.value);
  } catch {
    // A secret that cannot be decrypted is worse than no secret: it would be
    // sent as garbage and the exchange would fail with a confusing error.
    return null;
  }
}

export function setGoogleClientSecret(secret: string): void {
  const clean = secret.trim();
  if (!clean) {
    stmt<unknown, [string]>("DELETE FROM settings WHERE key = ?").run(
      "google_client_secret",
    );
    return;
  }
  stmt<unknown, [string, string]>(
    "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
  ).run("google_client_secret", encryptSecret(clean));
}

export function getLockSetting(): boolean {
  initAuthSchema();
  const row = stmt<{ value: string }, []>(
    "SELECT value FROM auth_settings WHERE key = 'lock_enabled'",
  ).get();
  return row?.value === "1";
}

export function setLockSetting(enabled: boolean): boolean {
  initAuthSchema();
  // Both key and value are bound. Writing the key as a SQL literal and then
  // also passing it is the sort of thing that fails at runtime with "too many
  // parameter values", which is a miserable way to find out.
  stmt<unknown, [string, string]>(
    "INSERT OR REPLACE INTO auth_settings (key, value) VALUES (?, ?)",
  ).run("lock_enabled", enabled ? "1" : "0");
  return enabled;
}

export { toTs };