// One-off: flip a setting in the live profile database.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import Database from "better-sqlite3";

const APP_DIR = path.join(os.homedir(), "AppData", "Roaming", "Electron");
const DB = path.join(APP_DIR, "nexus.sqlite3");

if (!fs.existsSync(DB)) {
  console.error("no database at " + DB);
  process.exit(1);
}

const key = process.argv[2];
const raw = process.argv[3];
// A value that is a number is a number; "true" and "false" are booleans;
// anything else is a string. Reading it as a number first is what keeps a
// theme id from being written as null.
const asNumber = Number(raw);
const parsed =
  raw === "true"
    ? true
    : raw === "false"
      ? false
      : raw !== "" && Number.isFinite(asNumber)
        ? asNumber
        : raw;

const db = new Database(DB);
const row = db.prepare("SELECT value FROM settings WHERE key = 'app'").get();
const settings = JSON.parse(row.value);
settings[key] = parsed;
db.prepare("UPDATE settings SET value = ? WHERE key = 'app'").run(JSON.stringify(settings));

const after = JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'app'").get().value);
console.log(`${key} = ${JSON.stringify(after[key])}`);
