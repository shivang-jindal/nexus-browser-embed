import { stmt, tx, toTs, toBool, fromBool } from "../db";
import { randomId } from "@nexus/shared/utils/id";
import type { Profile } from "@nexus/shared/types/browser";

/**
 * Browser profiles.
 *
 * A profile is a complete, isolated identity: its own persistent session
 * partition (so cookies, logins and storage never mix), its own workspaces,
 * its own theme and its own vault key. `is_default` doubles as "the profile to
 * open on launch", which is what makes a switch survive a restart.
 */

type Row = {
  id: string;
  name: string;
  email: string | null;
  avatar: string | null;
  color: string;
  is_default: number;
  sync_enabled: number;
  theme_id: string | null;
  created_at: number;
};

const SELECT_COLUMNS = `
  SELECT id, name, email, avatar, color, is_default, sync_enabled, theme_id, created_at
    FROM profiles`;

const SELECT_ALL = `${SELECT_COLUMNS} ORDER BY is_default DESC, created_at ASC`;

const toProfile = (r: Row): Profile => ({
  id: r.id,
  name: r.name,
  email: r.email,
  avatar: r.avatar,
  color: r.color,
  isDefault: toBool(r.is_default),
  syncEnabled: toBool(r.sync_enabled),
  themeId: r.theme_id,
  createdAt: new Date(r.created_at),
});

export function listProfiles(): Profile[] {
  return stmt<Row, []>(SELECT_ALL).all().map(toProfile);
}

export function getProfile(id: string): Profile | null {
  const row = stmt<Row, [string]>(SELECT_COLUMNS + " WHERE id = ?").get(id);
  return row ? toProfile(row) : null;
}

/** The profile to open on launch. Falls back to the oldest profile. */
export function defaultProfileId(): string | null {
  const row = stmt<Row, []>(`${SELECT_ALL} LIMIT 1`).get();
  return row?.id ?? null;
}

/**
 * Palette for profile avatars.
 *
 * Deliberately inside the app's green/black identity: a profile switcher full of
 * blue and purple dots would reintroduce exactly the colour the themes removed.
 */
const AVATAR_COLORS = [
  "#00e676",
  "#00f58c",
  "#76ff03",
  "#a0ff5a",
  "#00d97e",
  "#c6ff00",
  "#40ffb0",
  "#69ff0d",
];

export function createProfile(input: {
  name: string;
  email?: string | null;
  avatar?: string | null;
  color?: string | null;
  themeId?: string | null;
}): Profile {
  const name = input.name.trim();
  if (!name) throw new Error("Give the profile a name.");

  const count = stmt<{ n: number }, []>("SELECT COUNT(*) AS n FROM profiles").get()?.n ?? 0;
  const id = randomId("prof");
  const color =
    input.color?.trim() || AVATAR_COLORS[count % AVATAR_COLORS.length]!;

  const now = toTs(new Date());
  tx(() => {
    stmt<unknown, [string, string, string | null, string | null, string, string | null, number]>(
      `INSERT INTO profiles
         (id, name, email, avatar, color, is_default, sync_enabled, theme_id, created_at)
       VALUES (?, ?, ?, ?, ?, 0, 1, ?, ?)`,
    ).run(id, name, input.email ?? null, input.avatar ?? null, color, input.themeId ?? null, now);

    // Every profile needs somewhere to put tabs, or switching to it would
    // open a window with no workspace to add them to.
    stmt<unknown, [string, string, string, number, number]>(
      `INSERT INTO workspaces (id, profile_id, name, color, icon, is_pinned, position, created_at, updated_at)
       VALUES (?, ?, 'Personal', ?, NULL, 1, 0, ?, ?)`,
    ).run(randomId("ws"), id, color, now, now);
  });

  return getProfile(id)!;
}

export function updateProfile(
  id: string,
  patch: Partial<{
    name: string;
    email: string | null;
    avatar: string | null;
    color: string;
    syncEnabled: boolean;
    themeId: string | null;
  }>,
): Profile {
  const existing = stmt<Row, [string]>("SELECT * FROM profiles WHERE id = ?").get(id);
  if (!existing) throw new Error(`Unknown profile: ${id}`);

  stmt<unknown, [string, string | null, string | null, string, number, string | null, string]>(
    `UPDATE profiles
        SET name = ?, email = ?, avatar = ?, color = ?, sync_enabled = ?, theme_id = ?
      WHERE id = ?`,
  ).run(
    patch.name?.trim() || existing.name,
    patch.email !== undefined ? patch.email : existing.email,
    patch.avatar !== undefined ? patch.avatar : existing.avatar,
    patch.color ?? existing.color,
    patch.syncEnabled !== undefined ? fromBool(patch.syncEnabled) : existing.sync_enabled,
    patch.themeId !== undefined ? patch.themeId : existing.theme_id,
    id,
  );

  return getProfile(id)!;
}

/**
 * Delete a profile.
 *
 * The last profile cannot be deleted: without one there is nothing to open, and
 * a browser that refuses to start because the user removed every profile is a
 * browser nobody can recover.
 */
export function removeProfile(id: string): void {
  const count = stmt<{ n: number }, []>("SELECT COUNT(*) AS n FROM profiles").get()?.n ?? 0;
  if (count <= 1) throw new Error("This is the only profile; it cannot be deleted.");

  const existing = stmt<Row, [string]>("SELECT * FROM profiles WHERE id = ?").get(id);
  if (!existing) throw new Error(`Unknown profile: ${id}`);

  tx(() => {
    stmt<unknown, [string]>("DELETE FROM profiles WHERE id = ?").run(id);
    // Workspaces cascade, but the rows belonging to this profile are removed
    // explicitly so the count is right even with foreign keys off.
    stmt<unknown, [string]>("DELETE FROM workspaces WHERE profile_id = ?").run(id);
  });

  // If the deleted profile was the launch default, promote another one.
  if (toBool(existing.is_default)) {
    const next = stmt<Row, []>(`${SELECT_ALL} LIMIT 1`).get();
    if (next) setDefaultProfile(next.id);
  }
}

/** Make one profile the launch default. */
export function setDefaultProfile(id: string): Profile {
  const existing = stmt<Row, [string]>("SELECT id FROM profiles WHERE id = ?").get(id);
  if (!existing) throw new Error(`Unknown profile: ${id}`);

  tx(() => {
    stmt<unknown, []>("UPDATE profiles SET is_default = 0").run();
    stmt<unknown, [string]>("UPDATE profiles SET is_default = 1 WHERE id = ?").run(id);
  });

  return getProfile(id)!;
}