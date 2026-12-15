import { BrowserWindow } from "electron";
import { registerIpc } from "../ipc-registry";
import { controllerFor, createNexusWindow } from "../browser/window-manager";
import { stmt } from "../db";
import { randomId } from "@nexus/shared/utils/id";
import {
  listProfiles,
  getProfile,
  createProfile,
  updateProfile,
  removeProfile,
  setDefaultProfile,
} from "../services/profiles";
import { NEW_TAB_URL } from "../browser/window-controller";
import { protonStatus } from "../services/proton";

/**
 * Profile switching.
 *
 * Switching is a window swap, not an in-place reload. The reason is structural:
 * a profile owns a persistent session partition, its own theme and its own
 * vault key. None of those can be rebound on a window whose views have already
 * loaded, and rebuilding every view in place would race the session teardown.
 * Opening a fresh window and closing the old one gives a clean boundary - and
 * it is what every real browser does.
 */

/** The profile a window belongs to. */
function activeProfileId(): string | null {
  const row = stmt<{ profile_id: string }, []>(
    "SELECT profile_id FROM workspaces WHERE id = (SELECT id FROM workspaces ORDER BY position LIMIT 1)",
  ).get();
  return row?.profile_id ?? null;
}

/** A profile's first workspace, created if the profile somehow has none. */
function firstWorkspaceId(profileId: string): string {
  const row = stmt<{ id: string }, [string]>(
    "SELECT id FROM workspaces WHERE profile_id = ? ORDER BY position LIMIT 1",
  ).get(profileId);
  if (row) return row.id;

  const now = Date.now();
  const id = randomId("ws");
  stmt<unknown, [string, string, number, number]>(
    `INSERT INTO workspaces (id, profile_id, name, color, position, created_at, updated_at)
     VALUES (?, ?, 'Personal', '#00e676', 0, ?, ?)`,
  ).run(id, profileId, now, now);
  return id;
}

/**
 * Open a window for `profileId`, then close `previous`.
 *
 * The default profile is written first so the switch survives a restart, and
 * the new window is created before the old one closes - closing first would
 * tear down the app state the new window is about to read.
 */
function switchToProfile(profileId: string, previous: BrowserWindow | null): void {
  setDefaultProfile(profileId);

  createNexusWindow({
    workspaceId: firstWorkspaceId(profileId),
    profileId,
    urls: [NEW_TAB_URL],
  });

  if (previous && !previous.isDestroyed()) {
    // Deferred: closing the window that is serving this very IPC reply would
    // tear the channel down before the result reaches the renderer.
    setTimeout(() => {
      if (!previous.isDestroyed()) previous.close();
    }, 250);
  }
}

/**
 * Proton VPN detection.
 *
 * Reports what Proton tooling is installed and which local proxy ports are
 * listening, so the VPN page can say what is really available. Nexus never claims
 * to raise a tunnel on its own - see services/proton.ts for why, and what it can
 * do instead. Profile reading lives in services/vpn/profiles.ts and is
 * provider-neutral, so this is the only Proton-specific channel left.
 */
export function registerProtonHandlers(): void {
  registerIpc("proton:status", () => protonStatus());
}

export function registerProfileHandlers(): void {
  registerIpc("profiles:list", () => listProfiles());

  registerIpc("profiles:create", (event, input) => {
    const profile = createProfile({
      name: input.name,
      email: input.email ?? null,
      avatar: input.avatar ?? null,
      color: input.color ?? null,
      themeId: input.themeId ?? null,
    });

    // Switch straight into it: creating a profile and then hunting for it on a
    // list is worse than every other browser offers.
    switchToProfile(profile.id, BrowserWindow.fromWebContents(event.sender) ?? null);
    return profile;
  });

  registerIpc("profiles:update", (_e, input) => updateProfile(input.id, input.patch));

  registerIpc("profiles:delete", (_e, input) => {
    if (input.id === activeProfileId()) {
      throw new Error("Switch to another profile before deleting this one.");
    }
    removeProfile(input.id);
  });

  registerIpc("profiles:switch", (event, input) => {
    const profile = getProfile(input.id);
    if (!profile) throw new Error(`Unknown profile: ${input.id}`);

    const current = controllerFor(event.sender.id);
    switchToProfile(profile.id, current?.win ?? BrowserWindow.fromWebContents(event.sender));
    return profile;
  });
}