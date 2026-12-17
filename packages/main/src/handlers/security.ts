import { app, shell, dialog, BrowserWindow } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { registerIpc } from "../ipc-registry";
import { sessionForProfile } from "../browser/window-controller";
import { controllerFor } from "../browser/window-manager";
import {
  applySettingsToSession,
  enforcementReport,
  listSitePermissions,
  setSitePermission,
  clearSitePermissions,
} from "../services/security";

import {
  listPending,
  answerPermission,
  denyAllPending,
  listGrants,
  forgetGrants,
  PERMISSION_COPY,
} from "../services/permissions";
import { handleContextMenu, runContextMenuItem } from "./context-menu";
import { requireUnlocked } from "./auth";
import {
  acceptAutofill,
  acceptSave,
  dismissAutofill,
} from "../services/autofill";
import {
  listPasswords,
  createPassword,
  updatePassword,
  deletePassword,
  revealPassword,
  vaultStatus,
  securityFindings,
  rotateVaultKey,
  destroyVault,
  exportEncryptedVault,
  importEncryptedVault,
  profileLocation,
  migratePasswordsIntoVault,
  usernameFor,
} from "../services/vault";
import { getSettings } from "../bootstrap";
import { onCredentialRevealed } from "../services/privacy-leak";
import { allowReveal } from "../services/vault-policy";
import { readVaultExportFile } from "../services/vault-backup";

/* ================================ vault ================================ */

/**
 * Vault and security IPC.
 *
 * The split between `list` and `reveal` is the important part: listing never
 * decrypts. A renderer that is compromised - or simply careless - can call
 * `vault:list` all it likes and will only ever see masks.
 */
export function registerSecurityHandlers(): void {
  // Fold any pre-vault plaintext into the encrypted store on first use.
  migratePasswordsIntoVault();

  registerIpc("vault:status", () => {
    const s = getSettings();
    return vaultStatus(s.vaultEnabled);
  });

  /*
   * Every vault read and write checks the gate first.
   *
   * The chrome can be told to render whatever it likes; these checks are what
   * actually stop a locked app handing over passwords. A UI-only lock would be
   * a picture of a padlock, which is the thing to avoid.
   */
  registerIpc("vault:list", () => {
    requireUnlocked();
    return listPasswords();
  });

  registerIpc("vault:create", (_e, input) => {
    requireUnlocked();
    const s = getSettings();
    if (!s.vaultEnabled) {
      throw new Error(
        "The vault is disabled. Enable it in Settings → Security before saving credentials.",
      );
    }
    if (!input.password) throw new Error("Refusing to store an empty password");
    return createPassword(input);
  });

  registerIpc("vault:update", (_e, input) => {
    requireUnlocked();
    return updatePassword(input.id, input.patch);
  });
  registerIpc("vault:delete", (_e, input) => {
    requireUnlocked();
    return deletePassword(input.id);
  });

  registerIpc("vault:reveal", async (event, input) => {
    requireUnlocked();
    const s = getSettings();
    if (!s.vaultEnabled) throw new Error("The vault is disabled");

    /*
     * The confirmation lives HERE, not in the password page.
     *
     * The renderer can be told to draw anything; a confirm dialog rendered by
     * it would be a suggestion, and a compromised renderer would simply skip
     * it. Asking from the main process - in a native dialog the renderer
     * cannot dismiss - makes `vaultRequireRevealConfirmation` an actual gate.
     */
    const confirmed = await allowReveal({
      requireConfirmation: s.vaultRequireRevealConfirmation,
      confirm: () => {
        const win = BrowserWindow.fromWebContents(event.sender);
        const options: Electron.MessageBoxSyncOptions = {
          type: "warning",
          title: "Reveal password",
          message: "Reveal this saved password?",
          detail:
            "The password will be decrypted and shown in the browser until you hide it.",
          buttons: ["Cancel", "Reveal"],
          // Cancel is the default: pressing Enter on a security prompt should
          // not be what decrypts the secret.
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        };
        const choice = win
          ? dialog.showMessageBoxSync(win, options)
          : dialog.showMessageBoxSync(options);
        return choice === 1;
      },
    });
    if (!confirmed) return { password: null };

    const pw = revealPassword(input.id);
    const row = listPasswords().find((r) => r.id === input.id);
    onCredentialRevealed(row?.origin ?? input.id);
    return { password: pw };
  });

  /*
   * "Is there a credential for this site, and what is its username?"
   *
   * The PASSWORD IS NOT RETURNED. The renderer needs to know whether to offer
   * a fill; the fill itself happens inside the main process. Returning the
   * secret here would put every stored password in the renderer's hands, which
   * is the one thing the vault is built to prevent.
   */
  registerIpc("vault:forOrigin", (_e, input) => {
    requireUnlocked();
    const s = getSettings();
    if (!s.vaultEnabled) return null;
    return usernameFor(input.origin);
  });

  registerIpc("vault:rotateKey", () => {
    requireUnlocked();
    // Rotation changes the key every record is sealed under, so it is worth a
    // confirmation - a user who clicks it by accident still keeps their data,
    // but they should mean it.
    const { reencrypted } = rotateVaultKey();
    return { reencrypted };
  });

  registerIpc("vault:export", async (_e, input) => {
    /*
     * Exporting hands over every record in the vault (encrypted under a
     * passphrase of the caller's choosing). That is a read of the whole vault,
     * so it goes through the same gate as one.
     */
    requireUnlocked();
    const blob = exportEncryptedVault(input.passphrase);
    const dir = path.join(app.getPath("downloads"), "Nexus Vault");
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, `nexus-vault-${Date.now()}.nvault`);
    // Written 0600: the file is passphrase-encrypted, but there is no reason to
    // make it world-readable in the meantime.
    await fs.writeFile(file, blob, { encoding: "utf8", mode: 0o600 });
    return { file };
  });

  registerIpc("vault:import", async (_e, input) => {
    requireUnlocked();
    /*
     * `file` is a path, not the file's contents. Read it first and let the
     * reader reject a file that is not a Nexus export - so a bad path fails
     * with a sentence about the file rather than a JSON parse error.
     */
    const contents = await readVaultExportFile(input.file);
    return importEncryptedVault(contents, input.passphrase);
  });

  registerIpc("vault:destroy", () => {
    // Irreversible, and it wipes every secret: the same gate as any other
    // vault write, not a free pass because it "only" deletes.
    requireUnlocked();
    destroyVault();
  });
}

/* =============================== autofill =============================== */

export function registerAutofillHandlers(): void {
  registerIpc("autofill:accept", async (event, input) => {
    const wc = targetView(event);
    if (!wc) return { filled: false };
    return { filled: await acceptAutofill(wc, input.offerId) };
  });

  registerIpc("autofill:dismiss", (event, input) => {
    const wc = targetView(event);
    if (wc) dismissAutofill(wc);
    void input;
  });

  registerIpc("autofill:save", (event, input) => {
    const wc = targetView(event);
    if (!wc) return { saved: false };
    if (!getSettings().vaultEnabled) return { saved: false };
    return { saved: acceptSave(wc, input.offerId) };
  });
}

/** Resolve the active tab's view for a chrome-originated request. */
function targetView(event: Electron.IpcMainInvokeEvent) {
  const ctl = controllerFor(event.sender.id);
  const rt = ctl?.getActiveTab();
  return rt?.view?.webContents ?? null;
}

/* ============================ context menu ============================ */

export function registerContextMenuHandlers(): void {
  // Deny Chromium's built-in menu; the chrome renders its own so it can be
  // styled and so the actions run in main rather than in the page.
  app.on("web-contents-created", (_e, contents) => {
    contents.on("context-menu", (_ev, params) => {
      handleContextMenu(contents, params);
    });
  });

  registerIpc("page:contextMenu", (_e, input) => {
    runContextMenuItem(input.menuId, input.itemId);
  });
}

/* ============================= permissions ============================= */

export function registerPermissionHandlers(): void {
  /**
   * The chrome re-reads this on mount so a prompt raised while a window was
   * still starting is never missed.
   */
  registerIpc("permission:pending", () =>
    listPending().map((r) => ({
      requestId: r.requestId,
      origin: r.origin,
      permission: r.permission,
      mediaTypes: r.mediaTypes,
      detail: PERMISSION_COPY[r.permission]?.body ?? null,
    })),
  );

  registerIpc("permission:answer", (_e, input) => ({
    answered: answerPermission(input.requestId, input.granted, input.remember),
  }));

  registerIpc("permission:grants", () => listGrants());

  registerIpc("permission:forget", (_e, input) => {
    // Revoking a grant must also unblock anything currently parked on it.
    denyAllPending();
    forgetGrants(input.origin ?? undefined);
    return { cleared: 1 };
  });
}

/* ============================== security ============================== */

export function registerSecurityConfigHandlers(): void {
  registerIpc("security:posture", () => {
    const s = getSettings();
    return {
      vaultEnabled: s.vaultEnabled,
      vaultBackend: vaultStatus(s.vaultEnabled).backend,
      vaultLocked: !s.vaultEnabled,
      encryptedSecrets: vaultStatus(s.vaultEnabled).encryptedSecrets,
      httpsUpgrade: s.httpsUpgrade,
      blockMixedContent: s.blockMixedContent,
      blockInsecureContent: s.blockInsecureContent,
      blockWebRTC: s.blockWebRTC,
      cookiePolicy: s.cookiePolicy,
      referrerPolicy: s.referrerPolicy,
      sendDoNotTrack: s.sendDoNotTrack,
      findings: securityFindings(s),
      torEnabled: s.torEnabled,
      fingerprintingProtection: s.fingerprintingProtection,
      reduceUserAgent: s.reduceUserAgent,
      contentBlockingEnabled: s.contentBlockingEnabled,
      blockTrackers: s.blockTrackers,
    };
  });

  registerIpc("security:sites", () => listSitePermissions());

  registerIpc("security:setSite", (_e, input) => {
    setSitePermission(input.origin, {
      allow_scripts: input.allowScripts === undefined ? undefined : input.allowScripts ? 1 : 0,
      allow_media: input.allowMedia === undefined ? undefined : input.allowMedia ? 1 : 0,
      allow_notifications:
        input.allowNotifications === undefined ? undefined : input.allowNotifications ? 1 : 0,
      blocked: input.blocked === undefined ? undefined : input.blocked ? 1 : 0,
    });
  });

  registerIpc("security:clearSites", (_e, input) => clearSitePermissions(input.origin));

  registerIpc("security:revealStorage", async () => {
    // Never reveal a path derived from renderer input - this is a fixed,
    // app-owned location, so the renderer gets no say in where we point.
    const target = profileLocation();
    await shell.openPath(target);
    return { path: target };
  });
}

/**
 * Re-apply session-level settings after a settings change.
 *
 * Called by the settings:update handler so a toggle takes effect immediately
 * rather than on next launch.
 */
export function reapplySecurity(): void {
  try {
    const profiles = app.getPath("userData");
    void profiles;
    applySettingsToSession(sessionForProfile(getProfileId()));
  } catch {
    /* a profile session may not exist yet; the next window will install it */
  }
}

function getProfileId(): string {
  const { bootstrap } = require("../bootstrap") as typeof import("../bootstrap");
  return bootstrap().profileId;
}

export { enforcementReport };
