// Network firewall.
//
// Tracks every outbound connection and can block connections to known-bad
// destinations (malware domains, tracking pixels, telemetry endpoints). The
// block list is local and empty by default - the user populates it, or the
// browser ships a small built-in list of obvious telemetry hosts.
//
// Like everything else in Nexus, nothing is sent to a server. The list lives
// in SQLite under userData.

import { getDb, stmt } from "../db";
import { randomId } from "@nexus/shared/utils/id";

export type FirewallRule = {
  id: string;
  pattern: string;   // substring or regex
  isRegex: boolean;
  action: "block" | "allow";
  reason: string;
  createdAt: number;
};

const RULES_SQL = `
  CREATE TABLE IF NOT EXISTS firewall_rules (
    id        TEXT PRIMARY KEY,
    pattern   TEXT NOT NULL,
    is_regex  INTEGER NOT NULL DEFAULT 0,
    action    TEXT NOT NULL CHECK (action IN ('block','allow')),
    reason    TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
`;

getDb().exec(RULES_SQL);

const BUILT_IN: Omit<FirewallRule, "id" | "createdAt">[] = [
  // Common telemetry / tracking hosts that no browser should phone home to
  // without explicit user action.
  {
    pattern: "google-analytics.com",
    isRegex: false,
    action: "block",
    reason: "Google Analytics tracking",
  },
  {
    pattern: "googletagmanager.com",
    isRegex: false,
    action: "block",
    reason: "Google Tag Manager tracking",
  },
  {
    pattern: "facebook.com/tr",
    isRegex: false,
    action: "block",
    reason: "Facebook pixel tracking",
  },
  {
    pattern: "doubleclick.net",
    isRegex: false,
    action: "block",
    reason: "DoubleClick ad network",
  },
];

/** Seed built-in rules if the table is empty. */
export function seedFirewallRules(): void {
  const existing = stmt<{ n: number }, []>(
    "SELECT COUNT(*) AS n FROM firewall_rules",
  ).get();
  const n = existing?.n ?? 0;
  if (n > 0) return;

  const insert = stmt<unknown, [string, string, number, string, string, number]>(
    `INSERT INTO firewall_rules (id, pattern, is_regex, action, reason, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  for (const r of BUILT_IN) {
    insert.run(
      randomId("fw"),
      r.pattern,
      r.isRegex ? 1 : 0,
      r.action,
      r.reason,
      Date.now(),
    );
  }
}

/** List all firewall rules. */
export function listFirewallRules(): FirewallRule[] {
  const rows = stmt<{ id: string; pattern: string; is_regex: number; action: string; reason: string; created_at: number }, []>(
    "SELECT id, pattern, is_regex, action, reason, created_at FROM firewall_rules ORDER BY created_at DESC",
  ).all();
  return rows.map((r) => ({
    id: r.id,
    pattern: r.pattern,
    isRegex: r.is_regex === 1,
    action: r.action as "block" | "allow",
    reason: r.reason,
    createdAt: r.created_at,
  }));
}

/** Add a firewall rule. */
export function addFirewallRule(input: {
  pattern: string;
  isRegex: boolean;
  action: "block" | "allow";
  reason?: string;
}): FirewallRule {
  const id = randomId("fw");
  const now = Date.now();
  stmt<unknown, [string, string, number, string, string, number]>(
    `INSERT INTO firewall_rules (id, pattern, is_regex, action, reason, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.pattern,
    input.isRegex ? 1 : 0,
    input.action,
    input.reason ?? "",
    now,
  );
  return {
    id,
    pattern: input.pattern,
    isRegex: input.isRegex,
    action: input.action,
    reason: input.reason ?? "",
    createdAt: now,
  };
}

/** Remove a firewall rule. Returns true if something was deleted. */
export function removeFirewallRule(id: string): boolean {
  const existing = stmt<{ n: number }, [string]>(
    "SELECT COUNT(*) AS n FROM firewall_rules WHERE id = ?",
  ).get(id);
  const n = existing?.n ?? 0;
  if (n === 0) return false;
  stmt<unknown, [string]>("DELETE FROM firewall_rules WHERE id = ?").run(id);
  return true;
}

/** Check a URL against the rules. Returns "block" if any rule matches with
 *  block action (allow rules do not override block rules). */
export function checkFirewall(url: string): "block" | "allow" {
  const rules = listFirewallRules();
  let blocked = false;
  for (const r of rules) {
    const match = r.isRegex ? new RegExp(r.pattern).test(url) : url.includes(r.pattern);
    if (match && r.action === "block") blocked = true;
  }
  return blocked ? "block" : "allow";
}
