// Report whether a Google OAuth client id is configured, and where.
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const roots = [
  path.join(os.homedir(), "AppData", "Roaming", "Electron"),
  path.join(os.homedir(), "AppData", "Roaming", "nexus-browser"),
];

for (const root of roots) {
  const db = path.join(root, "nexus.sqlite3");
  if (!fs.existsSync(db)) continue;
  console.log("profile:", root);
  try {
    const conn = new Database(db, { readonly: true });
    const row = conn
      .prepare("SELECT value FROM settings WHERE key = 'google_client_id'")
      .get();
    console.log("  google_client_id:", row?.value ?? "(not set)");
    const accounts = conn
      .prepare("SELECT email, name, provider, last_signin_at FROM auth_accounts")
      .all();
    console.log("  auth accounts:", accounts.length);
    for (const a of accounts) {
      console.log(
        `    ${a.provider} ${a.email} lastSignIn=${a.last_signin_at ? new Date(a.last_signin_at).toISOString() : "never"}`,
      );
    }
    const google = conn
      .prepare("SELECT email, name FROM google_account")
      .all();
    console.log("  google_account rows:", google.length);
    for (const g of google) console.log(`    ${g.email} (${g.name})`);
    conn.close();
  } catch (err) {
    console.log("  (error)", err.message);
  }
}

console.log("env NEXUS_GOOGLE_CLIENT_ID:", process.env.NEXUS_GOOGLE_CLIENT_ID ?? "(not set)");
