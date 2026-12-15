import { app, dialog } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { registerIpc } from "../ipc-registry";
import { controllerFor } from "../browser/window-manager";
import {
  getSiteDisplay,
  hostOf,
  nextZoom,
  setSiteZoom,
} from "../services/site-display";
import type { WebContents } from "electron";

/**
 * Page actions.
 *
 * Everything here operates on the active tab's WebContentsView rather than on
 * the chrome's own renderer. That distinction is the whole point: the chrome is
 * a React shell, so "copy" sent to it would copy the tab strip's text, not the
 * page's selection. A browser's clipboard shortcuts have to reach the page.
 *
 * Each action resolves the active view at call time rather than caching it,
 * because the active tab changes constantly and a stale handle would silently
 * act on the wrong page.
 */

/** The active tab's view, or a reason it is not available. */
function activeView(event: Electron.IpcMainInvokeEvent): {
  wc: WebContents;
} | { error: string } {
  const ctl = controllerFor(event.sender.id);
  const view = ctl?.getActiveTab()?.view?.webContents ?? null;
  if (!view) return { error: "There is no active page." };
  return { wc: view };
}

export function registerPageActionHandlers(): void {
  /* ------------------------------ clipboard ------------------------------ */

  /**
   * Copy / cut / paste / select-all against the page.
   *
   * Electron exposes these on WebContents directly, so this is a thin forward.
   * It still has to exist: without it the chrome cannot reach the page, and a
   * Ctrl+C in Nexus would do nothing at all.
   */
  registerIpc("page:edit", (event, input) => {
    const target = activeView(event);
    if ("error" in target) throw new Error(target.error);

    switch (input.op) {
      case "copy":
        target.wc.copy();
        break;
      case "cut":
        target.wc.cut();
        break;
      case "paste":
        target.wc.paste();
        break;
      case "selectAll":
        target.wc.selectAll();
        break;
    }
  });

  /* -------------------------------- zoom -------------------------------- */

  /**
   * Zoom the active page.
   *
   * The zoom is remembered PER SITE, which is the behaviour Chrome has and
   * which the old implementation did not: it used Chromium's discrete zoom
   * levels on the webContents, so the setting was lost the moment you
   * navigated, and every site you had enlarged went back to normal the
   * second you pressed back.
   *
   * The level is reported as a percentage as well as a factor, because the
   * chrome shows it to the person.
   */
  registerIpc("page:zoom", (event, input) => {
    const target = activeView(event);
    if ("error" in target) throw new Error(target.error);

    /*
      The TAB's record of the address, not the webContents' own.

      They differ while a page is loading: the tab knows where it is going
      the moment the navigation starts, while the webContents only reports
      the new address once the page commits. A zoom applied to a loading
      page has to belong to the site it is loading.
    */
    const ctl = controllerFor(event.sender.id);
    const host = hostOf(ctl?.getActiveTab()?.tab.url ?? "") ?? "";
    if (!host) return { level: 0, zoom: 1 };

    const current = getSiteDisplay(host).zoom;
    const next =
      input.action === "reset"
        ? 1
        : nextZoom(current, input.action === "in" ? "in" : "out");

    try {
      target.wc.setZoomFactor(next);
    } catch {
      /* the view may be gone */
    }
    setSiteZoom(host, next);

    return { level: 0, zoom: next };
  });

  /* ------------------------------- print ------------------------------- */

  /**
   * Print through the active page's own webContents.
   *
   * `silent: false` opens the OS print dialog. Using the chrome's webContents
   * here would print the browser UI instead of the page.
   */
  registerIpc("page:print", (event) => {
    const target = activeView(event);
    if ("error" in target) throw new Error(target.error);

    target.wc.print(
      { silent: false, printBackground: true },
      (success, reason) => {
        if (!success && reason && reason !== "cancelled") {
          console.warn("[print] failed:", reason);
        }
      },
    );
  });

  /**
   * Save the page as a PDF.
   *
   * Electron has no "save page as HTML" equivalent to Chromium's, so this is
   * the honest version: render the current page to PDF and write it where the
   * user chooses. It produces a real, readable, printable artefact rather than
   * pretending to save the original HTML with its assets.
   */
  registerIpc("page:savePdf", async (event, input) => {
    const target = activeView(event);
    if ("error" in target) throw new Error(target.error);

    const suggested = (input.suggestedName || "page").replace(/[\\/:*?"<>|]/g, "-");
    const result = await dialog.showSaveDialog(BrowserWindowFor(event), {
      title: "Save page as PDF",
      defaultPath: path.join(app.getPath("downloads"), `${suggested}.pdf`),
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (result.canceled || !result.filePath) return { saved: false as const, path: null };

    const data = await target.wc.printToPDF({
      printBackground: true,
      // A4 at 96dpi is close enough to what the print dialog would produce.
      pageSize: "A4",
      margins: { marginType: "default" },
    });
    await fs.writeFile(result.filePath, data);
    return { saved: true as const, path: result.filePath };
  });

  /* ---------------------------- hard reload ---------------------------- */

  registerIpc("page:reloadHard", (event) => {
    const target = activeView(event);
    if ("error" in target) throw new Error(target.error);
    // ignoreCache is the whole point of a hard reload.
    target.wc.reloadIgnoringCache();
  });

  /** Stop loading the active page. */
  registerIpc("page:stop", (event) => {
    const target = activeView(event);
    if ("error" in target) throw new Error(target.error);
    target.wc.stop();
  });
}

/**
 * The window that owns a request, for dialogs that need a parent.
 *
 * `BrowserWindow.fromWebContents` gives the right window when the sender is a
 * chrome WebContentsView; the fallback keeps the call working if that ever
 * changes.
 */
function BrowserWindowFor(event: Electron.IpcMainInvokeEvent) {
  const { BrowserWindow } = require("electron") as typeof import("electron");
  return BrowserWindow.fromWebContents(event.sender) ?? BrowserWindow.getAllWindows()[0]!;
}