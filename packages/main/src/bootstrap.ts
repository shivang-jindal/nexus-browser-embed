import { toTs, fromTs, fromBool, stmt } from "./db";
import { randomId } from "@nexus/shared/utils/id";
import {
  AccentColorSchema,
  DEFAULT_SETTINGS,
  SHIPPED_THEMES,
} from "@nexus/shared/types/browser";
import type { Settings } from "@nexus/shared/types/browser";

export type Boot = { profileId: string; workspaceId: string };

/**
 * Creates the default Google-account profile, its first workspace, the shipped
 * theme and default settings. Idempotent - safe on every launch.
 */
export function bootstrap(): Boot {
  const now = toTs(new Date());

  const existingProfile = stmt<{ id: string }, []>(
    "SELECT id FROM profiles WHERE is_default = 1 LIMIT 1",
  ).get();

  let profileId = existingProfile?.id;
  if (!profileId) {
    profileId = randomId("prof");
    stmt<unknown, [string, string, number]>(
      `INSERT INTO profiles (id, name, email, avatar, color, is_default, sync_enabled, theme_id, created_at)
       VALUES (?, 'Personal', NULL, NULL, '#00e676', 1, 1, ?, ?)`,
    ).run(profileId, "nexus-nocturne", now);
  }

  const existingWorkspace = stmt<{ id: string }, [string]>(
    "SELECT id FROM workspaces WHERE profile_id = ? ORDER BY position LIMIT 1",
  ).get(profileId);

  let workspaceId = existingWorkspace?.id;
  if (!workspaceId) {
    workspaceId = randomId("ws");
    stmt<unknown, [string, string, number, number]>(
      `INSERT INTO workspaces (id, profile_id, name, color, icon, is_pinned, position, created_at, updated_at)
       VALUES (?, ?, 'Personal', '#00e676', NULL, 1, 0, ?, ?)`,
    ).run(workspaceId, profileId, now, now);
  }

  seedTheme();
  seedSettings();
  seedBookmarks();
  seedAddonDefaults();

  return { profileId, workspaceId };
}

function seedTheme(): void {
  // Seed every shipped identity. Idempotent, and the upsert also back-fills
  // themes added in a later version into an existing profile - and refreshes
  // a shipped theme's tokens when a release fixes one (a contrast failure,
  // say). There is no user theme editor, so a shipped id is always the
  // shipped theme.
  const ins = stmt<unknown, [string, string, string, string, string]>(
    `INSERT INTO themes (id, name, variant, author, description, tokens)
     VALUES (?, ?, ?, 'Nexus', ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       variant = excluded.variant,
       description = excluded.description,
       tokens = excluded.tokens`,
  );

  for (const theme of SHIPPED_THEMES) {
    ins.run(
      theme.id,
      theme.name,
      theme.variant,
      theme.description,
      JSON.stringify(theme.tokens),
    );
  }

  // A stored themeId pointing at a theme that no longer exists would render
  // whatever the CSS defaults happen to be, so fall back to the first theme.
  const wanted = getSettings().themeId;
  const known = stmt<{ n: number }, [string]>(
    "SELECT COUNT(*) AS n FROM themes WHERE id = ?",
  ).get(wanted);
  if (!known?.n) saveSettings({ ...getSettings(), themeId: SHIPPED_THEMES[0]!.id });
}

function seedSettings(): void {
  const row = stmt<{ value: string }, []>(
    "SELECT value FROM settings WHERE key = 'app'",
  ).get();
  if (row) return;
  stmt<unknown, [string]>("INSERT INTO settings (key, value) VALUES ('app', ?)").run(
    JSON.stringify(DEFAULT_SETTINGS),
  );
}

export function getSettings(): Settings {
  const row = stmt<{ value: string }, []>(
    "SELECT value FROM settings WHERE key = 'app'",
  ).get();
  if (!row) return { ...DEFAULT_SETTINGS };
  try {
    const stored = {
      ...DEFAULT_SETTINGS,
      ...(JSON.parse(row.value) as Partial<Settings>),
    };
    // A settings blob written by an older build can hold an accent that the
    // current schema would reject. Rather than letting it reach --nx-accent,
    // fall back to "no override" so the theme's own accent is used.
    if (!AccentColorSchema.safeParse(stored.accentColor).success) {
      stored.accentColor = DEFAULT_SETTINGS.accentColor;
    }
    return stored;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: Settings): void {
  stmt<unknown, [string]>(
    "INSERT INTO settings (key, value) VALUES ('app', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(JSON.stringify(s));
}

function seedBookmarks(): void {
  const count = stmt<{ n: number }, []>("SELECT COUNT(*) AS n FROM bookmarks").get()!.n;
  if (count > 0) return;

  const now = toTs(new Date());
  const root = randomId("bm");
  stmt<unknown, [string, number, number]>(
    `INSERT INTO bookmarks (id, parent_id, folder, title, url, icon, order_index, created_at, updated_at)
     VALUES (?, NULL, 1, 'Favourites', NULL, NULL, 0, ?, ?)`,
  ).run(root, now, now);

  const defaults: Array<[string, string]> = [
    ["Google", "https://www.google.com"],
    ["YouTube", "https://www.youtube.com"],
    ["GitHub", "https://github.com"],
    ["Wikipedia", "https://en.wikipedia.org"],
  ];
  const ins = stmt<
    unknown,
    [string, string, string, string, number, number, number]
  >(
    `INSERT INTO bookmarks (id, parent_id, folder, title, url, icon, order_index, created_at, updated_at)
     VALUES (?, ?, 0, ?, ?, NULL, ?, ?, ?)`,
  );
  defaults.forEach(([title, url], i) => {
    ins.run(randomId("bm"), root, title, url, i, now, now);
  });
}

function seedAddonDefaults(): void {
  const count = stmt<{ n: number }, []>("SELECT COUNT(*) AS n FROM addons").get()!.n;
  if (count > 0) return;

  const now = toTs(new Date());
  const builtins = [
    {
      id: "nexus.darkreader",
      name: "Dark Reader",
      version: "1.0.0",
      description: "Forces dark mode on sites that resist it.",
      perms: ["content"],
    },
    {
      id: "nexus.decookie",
      name: "Decookie",
      version: "1.0.0",
      description: "Periodically expires tracking cookies.",
      perms: ["cookies"],
    },
    {
      id: "nexus.tabsorter",
      name: "Tab Sorter",
      version: "1.0.0",
      description: "Sorts and groups tabs by domain.",
      perms: ["tabs"],
    },
  ];

  const ins = stmt<
    unknown,
    [string, string, string, string, number, string, number]
  >(
    `INSERT INTO addons (id, name, version, description, author, enabled, permissions, source, installed_at)
     VALUES (?, ?, ?, ?, 'Nexus', ?, ?, 'builtin', ?)`,
  );
  for (const a of builtins) {
    ins.run(
      a.id,
      a.name,
      a.version,
      a.description,
      fromBool(false),
      JSON.stringify(a.perms),
      now,
    );
  }
}

export { fromTs };