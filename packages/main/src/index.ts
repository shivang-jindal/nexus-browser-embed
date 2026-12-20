import { app, BrowserWindow, powerMonitor } from "electron";
import fs from "node:fs";
import path from "node:path";
import { registerNexusProtocol, installNexusHandler } from "./protocol";
import { createNexusWindow, allControllers, snapshotSession, markAppQuitting } from "./browser/window-manager";
import { registerAllHandlers } from "./handlers";
import { initAuth, hasLocalPassphrase, isUnlocked, lockNow } from "./handlers/auth";
import { getLockSetting } from "./services/auth";
import { getDb, closeDb, stmt, toTs } from "./db";
import { bootstrap, getSettings } from "./bootstrap";
import {
  loadFromCache,
  loadFilterLists,
} from "./services/adblock";
import { randomId } from "@nexus/shared/utils/id";
import { upsertDownload, trackDownload, downloadById } from "./handlers/data";
import { homepageTarget } from "./services/startup";
import { shouldAutoLock, shouldLockOnSystemEvent, AUTO_LOCK_POLL_MS } from "./services/auto-lock";
import { clearSessionData } from "./services/clear-on-exit";
import { loadSession, saveSession } from "./services/session";
import {
  mapDownloadItemState,
  planDownloadSave,
} from "./services/download-policy";
import { emit } from "./ipc-registry";

process.env.NX_APP_VERSION = app.getVersion();

/**
 * A browser must survive a fault in one handler: tab, page or addon code
 * should not be able to take the whole app down. Without this, Electron shows
 * a MODAL error dialog for an uncaught exception, which blocks the event loop
 * and makes the app impossible to quit or restart.
 */
process.on("uncaughtException", (err) => {
  console.error("[main] uncaught exception (contained):", err);
});
process.on("unhandledRejection", (reason) => {
  console.error("[main] unhandled rejection (contained):", reason);
});

registerNexusProtocol();

/**
 * Hardening must run before `app.whenReady`.
 *
 * `lockCommandLine` removes `--remote-debugging-port`, and that switch is only
 * honoured if it is gone before Chromium finishes reading the command line.
 * Moving this into a ready handler would leave the port open for the whole
 * startup window.
 */
import {
  lockCommandLine,
  applyDevToolsPolicy,
  installApplicationMenu,
  hardenWebContents,
  verifyIntegrity,
  reportIntegrity,
  isDev,
} from "./services/hardening";

lockCommandLine();
hardenWebContents();

/* ---------------------------- single instance ---------------------------- */

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const first = allControllers()[0];
    if (!first) return;
    const win = BrowserWindow.fromId(first.win.id);
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
}

/* ------------------------------ downloads ------------------------------ */

function registerDownloads(profileId: string): void {
  // Downloads are per-profile, so the default session is the right hook only
  // for the bootstrap profile; real profiles use sessionForProfile.
  const { sessionForProfile } =
    require("./browser/window-controller") as typeof import("./browser/window-controller");
  const sess = sessionForProfile(profileId);

  sess.on("will-download", (_e, item) => {
    const id = randomId("dl");
    trackDownload(id, item);

    /*
      Where the file goes.

      Both settings used to be decorative: every download was written to the
      OS downloads folder without asking, whatever `downloadDir` said and
      whatever `askWhereToSave` was set to. A plan with no save path makes
      Electron show its own save dialog, which is exactly what "ask where to
      save" means.
    */
    const settings = getSettings();
    const plan = planDownloadSave({
      filename: item.getFilename(),
      existingPath: item.getSavePath(),
      askWhereToSave: settings.askWhereToSave,
      downloadDir: settings.downloadDir,
      defaultDownloadsDir: app.getPath("downloads"),
    });
    if (plan.action === "keep") {
      item.setSavePath(plan.path);
    } else if (plan.action === "save") {
      try {
        fs.mkdirSync(path.dirname(plan.path), { recursive: true });
        item.setSavePath(plan.path);
      } catch (err) {
        // A configured folder that cannot be created (unplugged drive, bad
        // path) must not swallow the download: fall back to the OS folder.
        console.warn("[downloads] falling back to the downloads folder:", err);
        item.setSavePath(path.join(app.getPath("downloads"), path.basename(plan.path)));
      }
    } else {
      item.setSaveDialogOptions({ defaultPath: plan.defaultPath });
    }

    const write = (state: ReturnType<typeof mapDownloadItemState>): void => {
      upsertDownload({
        id,
        url: item.getURL(),
        filename: item.getFilename(),
        // Empty until the user has picked a location in the save dialog,
        // which is the truth rather than a guessed path.
        path: item.getSavePath() || null,
        total: item.getTotalBytes(),
        received: item.getReceivedBytes(),
        state,
        mime: item.getMimeType(),
        completedAt: state === "completed" ? toTs(new Date()) : null,
      });
      const row = downloadById(id);
      if (row) emit("downloads:onUpdated", row);
    };

    write("pending");

    item.on("updated", (_event, state) =>
      write(mapDownloadItemState(state, item.isPaused())),
    );
    item.once("done", (_event, state) =>
      write(mapDownloadItemState(state, false)),
    );
  });
}

/* ---------------------------- permissions ---------------------------- */

/**
 * Permission handling used to live here, permissive, installed on every
 * `web-contents-created`. That silently replaced the stricter session handler
 * in services/security.ts the first time a tab was opened, so the
 * deny-by-default posture was never actually in force.
 *
 * The single authority is now services/permissions.ts, which prompts the user
 * and persists their answer. Nothing registers a handler from this file.
 */

/* ------------------------------ auto-lock ------------------------------ */

/**
 * Re-lock an idle session.
 *
 * `vaultAutoLockSeconds` was stored and never read. The gate it should close
 * already exists (`handlers/auth.ts`), so the missing piece is only a clock:
 * every ten seconds, ask the OS how long it has been since the last input and
 * lock when that exceeds the setting.
 *
 * Idle time comes from the OS rather than from IPC traffic so that "idle"
 * means the person is away from the machine - not merely that the browser is
 * in the background while they type in another app.
 */
function startAutoLockWatch(): void {
  const timer = setInterval(() => {
    try {
      const idleSeconds = powerMonitor.getSystemIdleTime();
      const { vaultAutoLockSeconds } = getSettings();
      if (
        shouldAutoLock({
          autoLockSeconds: vaultAutoLockSeconds,
          idleSeconds,
          unlocked: isUnlocked(),
          lockConfigured: getLockSetting(),
          hasPassphrase: hasLocalPassphrase(),
        })
      ) {
        lockNow();
      }
    } catch (err) {
      console.warn("[auto-lock] check failed:", err);
    }
  }, AUTO_LOCK_POLL_MS);
  // A timer must never be the reason the app cannot quit.
  timer.unref?.();
}

/**
 * Lock the gate when the operating system suspends or the screen locks.
 *
 * An idle timer cannot see a laptop lid closing or a user pressing Win+L, and
 * those are exactly the moments the machine becomes unattended. The setting
 * defaults on; the same one-way-door rule as the idle lock applies (no
 * passphrase, no lock).
 */
function startSystemLockWatch(): void {
  const maybeLock = () => {
    try {
      const { lockOnSystemSleep } = getSettings();
      if (
        shouldLockOnSystemEvent({
          enabled: lockOnSystemSleep,
          unlocked: isUnlocked(),
          lockConfigured: getLockSetting(),
          hasPassphrase: hasLocalPassphrase(),
        })
      ) {
        lockNow();
      }
    } catch (err) {
      console.warn("[auto-lock] system lock failed:", err);
    }
  };
  powerMonitor.on("suspend", maybeLock);
  powerMonitor.on("lock-screen", maybeLock);
}

/* ------------------------------- boot -------------------------------- */

void app.whenReady().then(() => {
  const { profileId, workspaceId } = (getDb(), bootstrap());

  // The lock state must exist before any handler can be called, and the gate
  // starts shut: `unlocked` is false unless there is no passphrase configured,
  // so a restart always re-locks.
  initAuth();

  // Verify the shipped bundles before any window exists, so a tampered build
  // is reported rather than quietly running.
  const integrity = verifyIntegrity();
  reportIntegrity(integrity);
  const devToolsEnabled = !isDev && false; // gated below via settings
  applyDevToolsPolicy(devToolsEnabled || isDev);
  installApplicationMenu(isDev);

  installNexusHandler();

  // Blocking is active immediately from cache, then refreshes in background.
  loadFromCache();
  void loadFilterLists();
  // Deliberately NOT attached to session.defaultSession: that is the session
  // the browser chrome itself uses, and a filter list must never be able to
  // block our own UI. Profile sessions get the hook in window-manager.

  registerDownloads(profileId);
  registerAllHandlers({ profileId, workspaceId });

  /*
    Start the idle sweep.

    Background tabs that nobody is looking at are still renderer processes, and
    they are still burning CPU. Putting them to sleep after a few minutes of
    quiet is the one saving big enough to notice on an older machine.
  */
  try {
    const { startPowerWatch } =
      require("./services/power") as typeof import("./services/power");
    startPowerWatch();
  } catch (err) {
    console.warn("[power] could not start the idle sweep:", err);
  }

  startAutoLockWatch();
  startSystemLockWatch();

  /*
   * Restore the whole window arrangement, not just one window's tabs.
   *
   * A saved session with more than one window is the user having deliberately
   * arranged their workspace, so every window comes back. With one window (or
   * none) the older per-workspace tab restore is used, which is the behaviour
   * that predates session files.
   */
  const saved = loadSession();
  if (saved.windows.length > 1) {
    for (const w of saved.windows) {
      createNexusWindow({
        workspaceId: w.workspaceId,
        profileId,
        urls: w.urls.length ? w.urls : [homepageTarget()],
        ...(w.bounds ? { bounds: w.bounds } : {}),
      });
    }
  } else {
    createNexusWindow({
      workspaceId,
      profileId,
      urls: restoreUrls(workspaceId),
    });
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createNexusWindow({
        workspaceId,
        profileId,
        urls: [homepageTarget()],
      });
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

/*
 * Set once the exit cleanup has been handed off.
 *
 * `before-quit` can fire more than once (the cleanup itself calls app.quit()),
 * so the second pass must be allowed through untouched or the app would never
 * actually exit.
 */
let exitCleanupStarted = false;

app.on("before-quit", (event) => {
  if (exitCleanupStarted) return;

  /*
   * Save the window arrangement on the way out.
   *
   * `before-quit` fires BEFORE the windows close, so this is the one moment
   * where every window is still alive and can be recorded. The per-window
   * "closed" handler deliberately does NOT save during a quit, because by then
   * the windows it would have recorded are already gone.
   */
  try {
    markAppQuitting();
    saveSession(snapshotSession());
  } catch {
    /* a session that cannot be saved must not block quitting */
  }

  /*
   * `clearOnExit`: wipe what the browsing session accumulated.
   *
   * Electron does not wait for async work in `before-quit`, so the quit is
   * held back for exactly as long as the clearing takes and re-issued after.
   * Only cookies, site storage, the HTTP cache and HTTP auth are cleared -
   * history, downloads, bookmarks, saved tabs and the password vault survive.
   */
  if (getSettings().clearOnExit) {
    event.preventDefault();
    exitCleanupStarted = true;
    void runExitCleanup();
    return;
  }

  closeDb();
});

async function runExitCleanup(): Promise<void> {
  try {
    const { sessionForProfile } =
      require("./browser/window-controller") as typeof import("./browser/window-controller");

    // Every profile that has a window (or the bootstrap one if none is left).
    const profileIds = new Set(allControllers().map((c) => c.profileId));
    if (profileIds.size === 0) profileIds.add(bootstrap().profileId);

    const outcome = await clearSessionData(
      [...profileIds].map((id) => sessionForProfile(id)),
    );
    if (outcome.failed > 0) {
      console.warn(
        `[exit] cleared ${outcome.cleared} session(s), ${outcome.failed} failed`,
      );
    }
  } catch (err) {
    console.warn("[exit] could not clear browsing data:", err);
  } finally {
    closeDb();
    app.quit();
  }
}

/** Restore the previous session for a workspace, capped to a sane number. */
function restoreUrls(workspaceId: string): string[] {
  const rows = stmt<{ url: string }, [string]>(
    "SELECT url FROM tabs WHERE workspace_id = ? ORDER BY position ASC LIMIT 32",
  ).all(workspaceId);
  const urls = rows.map((r) => r.url);
  // Nothing to restore: this is a fresh start, so open the homepage.
  return urls.length ? urls : [homepageTarget()];
}
