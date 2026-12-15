import { registerIpc } from "../ipc-registry";
import { controllerFor } from "../browser/window-manager";
import { listSitePermissions } from "../services/security";
import { sweepIdleTabs } from "../services/power";

/**
 * Zen mode and the per-site permission read.
 *
 * ZEN MODE
 * --------
 * A reading mode that is not a different page. The tab stays the tab, the
 * history stays the history, and nothing about the session changes - the chrome
 * simply gets out of the way.
 *
 * It is deliberately per-window rather than global: someone with two windows
 * open may want one of them clean and the other not. The flag lives on the
 * window controller, so it cannot outlive the window it belongs to.
 *
 * SITE PERMISSIONS
 * ----------------
 * The omnibox's site panel needs to show what is currently allowed for the
 * page in front of the user. `security:sites` lists every origin ever
 * recorded, which is the wrong shape for a menu with four toggles in it.
 */

export function registerZenHandlers(): void {
  registerIpc("power:sweep", () => sweepIdleTabs());

  registerIpc("zen:state", (event) => {
    const ctl = controllerFor(event.sender.id);
    return { active: ctl ? ctl.isZen() : false };
  });

  registerIpc("zen:set", (event, input) => {
    const ctl = controllerFor(event.sender.id);
    if (!ctl) return;

    ctl.setZen(input.active);

    /*
     * The chrome is told directly, because this is a window-level mode and
     * going through the event bus would deliver it to every window.
     */
    try {
      ctl.chrome.webContents.send("zen:onChanged", { active: input.active });
    } catch {
      /* the chrome may already be gone */
    }
  });

  /**
   * The effective permissions for one origin.
   *
   * Defaults matter: an origin that has never been recorded has no overrides,
   * which is NOT the same as being blocked. Reporting that as blocked would
   * make every site look hostile, and the panel would be a lie.
   */
  registerIpc("security:site", (_e, input) => {
    const origin = input.origin.trim().toLowerCase();
    const row = listSitePermissions().find((r) => r.origin === origin);

    if (!row) {
      return {
        origin,
        isDefault: true,
        allowScripts: true,
        allowMedia: true,
        allowNotifications: true,
        blocked: false,
      };
    }

    return {
      origin,
      isDefault: false,
      allowScripts: row.allow_scripts === 1,
      allowMedia: row.allow_media === 1,
      allowNotifications: row.allow_notifications === 1,
      blocked: row.blocked === 1,
    };
  });
}
