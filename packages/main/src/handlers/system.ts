import os from "node:os";
import { dialog, shell } from "electron";
import { registerIpc, emit } from "../ipc-registry";
import { controllerFor } from "../browser/window-manager";
import { getSettings, saveSettings } from "../bootstrap";
import { stmt, toTs, fromTs } from "../db";
import { randomId } from "@nexus/shared/utils/id";
import { openExternal } from "../browser/popup";
import { classify, ENGINES, buildSearch, displayHost } from "../services/search";
import {
  listEngines,
  addCustomEngine,
  removeCustomEngine,
} from "../services/engines";
import { NEW_TAB_URL } from "../browser/window-controller";
import type { SearchResult, Settings } from "@nexus/shared/types/browser";

/* =============================== os / shell =============================== */

export function registerOsHandlers(): void {
  registerIpc("os:info", () => {
    const p = process.platform;
    const platform = p === "win32" || p === "darwin" ? p : "linux";
    const a = process.arch;
    const arch = a === "x64" || a === "arm64" ? a : "ia32";
    return {
      platform,
      release: os.release(),
      arch,
      cpuCount: os.cpus().length,
      totalMemBytes: os.totalmem(),
    };
  });
}

export function registerShellHandlers(): void {
  registerIpc("shell:openExternal", async (_e, input) => {
    const ok = await openExternal(input.url);
    if (!ok) throw new Error(`Refused to open external URL: ${input.url}`);
  });

  registerIpc("shell:openPath", (_e, input) => {
    void shell.openPath(input.path);
  });
}

/* ================================ dialogs ================================ */

export function registerDialogHandlers(): void {
  registerIpc("dialogs:alert", (event, input) => {
    const win = controllerFor(event.sender.id)?.win;
    dialog.showMessageBoxSync(win!, {
      type: "info",
      title: input.title,
      message: input.title,
      detail: input.message,
      buttons: ["OK"],
    });
  });

  registerIpc("dialogs:confirm", (event, input) => {
    const win = controllerFor(event.sender.id)?.win;
    const r = dialog.showMessageBoxSync(win!, {
      type: "question",
      title: input.title,
      message: input.title,
      detail: input.message,
      buttons: ["Cancel", "OK"],
      cancelId: 0,
      defaultId: 1,
      noLink: true,
    });
    return r === 1;
  });

  registerIpc("dialogs:prompt", (event, input) => {
    const win = controllerFor(event.sender.id)?.win;
    const r = dialog.showMessageBoxSync(win!, {
      type: "question",
      title: input.title,
      message: input.title,
      // showMessageBoxSync cannot render a text field; OK yields the default.
      detail: `${input.message}\n\n(Cancel returns nothing; OK returns the default value.)`,
      buttons: ["Cancel", "OK"],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    return r === 1 ? (input.default ?? "") : null;
  });
}

/* =============================== settings =============================== */

export function registerSettingsHandlers(): void {
  registerIpc("settings:get", () => getSettings());

  registerIpc("settings:update", (_e, input) => {
    const next: Settings = { ...getSettings(), ...input.patch };
    saveSettings(next);
    emit("settings:onChanged", next);

    // The DevTools gate and the session-level security hooks are runtime
    // policy, not persisted state: flipping a switch has to take effect now,
    // not on next launch.
    try {
      const { syncDevToolsPolicy } = require("./devtools") as typeof import("./devtools");
      const { applySettingsToSession } =
        require("../services/security") as typeof import("../services/security");
      const { sessionForProfile } =
        require("../browser/window-controller") as typeof import("../browser/window-controller");
      const { bootstrap } =
        require("../bootstrap") as typeof import("../bootstrap");

      syncDevToolsPolicy();
      applySettingsToSession(sessionForProfile(bootstrap().profileId));

      /*
        The power settings are runtime policy too: the renderer cap, eco mode
        and the idle sleep all take effect the moment they change. Without
        this the numbers in the settings page and the memory panel were
        showing values that nothing was using.
      */
      const { applyPowerSettings } =
        require("../services/power") as typeof import("../services/power");
      applyPowerSettings(next);
    } catch (err) {
      console.warn("[settings] could not re-apply runtime policy:", err);
    }

    return next;
  });
}

/* ================================ search ================================ */

const likePattern = (q: string): string =>
  `%${q.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;

export function registerSearchHandlers(ctx: { profileId: string }): void {
  /*
   * `search:providers` is gone.
   *
   * It listed the built-in engines, which is exactly what `search:engines` lists
   * - the custom engine store already includes the built-ins. Two channels
   * returning the same thing is one too many.
   */

  registerIpc("search:engines", () =>
    listEngines().map((e) => ({ id: e.id, name: e.name, urlTemplate: e.urlTemplate })),
  );

  registerIpc("search:addEngine", (_e, input) => {
    const added = addCustomEngine(input);
    return { id: added.id, name: added.name, urlTemplate: added.urlTemplate };
  });

  registerIpc("search:removeEngine", (_e, input) => {
    removeCustomEngine(input.id);

    // If the engine being removed was the active one, fall back to the first
    // built-in rather than leaving the browser with an engine that is gone.
    if (getSettings().searchEngine === input.id) {
      const next: Settings = { ...getSettings(), searchEngine: ENGINES[0]!.id };
      saveSettings(next);
      emit("settings:onChanged", next);
    }
  });

  registerIpc("search:query", (_e, input) => {
    const limit = input.limit ?? 8;
    const q = input.query.trim();
    if (!q) return [];

    const results: SearchResult[] = [];
    const settings = getSettings();
    const cls = classify(q, settings.searchEngine);

    // A bare domain is offered as "go to" before any history/bookmark match.
    if (cls.kind === "url") {
      results.push({
        title: displayHost(cls.url),
        url: cls.url,
        description: cls.url,
        favicon: null,
        kind: "suggestion",
      });
    }

    // An internal `nexus://` address is a navigation target, not a search
    // query. Offering it as a "go to" keeps the omnibox (and anything else
    // that calls search:query) from turning nexus://brand into a Google
    // search for the literal text.
    if (cls.kind === "internal") {
      results.push({
        title: displayHost(cls.url),
        url: cls.url,
        description: "Nexus page",
        favicon: null,
        kind: "suggestion",
      });
    }

    const like = likePattern(q);

    const bookmarks = stmt<
      { id: string; title: string; url: string },
      [string, string, number]
    >(
      `SELECT id, title, url FROM bookmarks
       WHERE url IS NOT NULL AND (title LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\')
       ORDER BY order_index LIMIT ?`,
    ).all(like, like, limit);
    for (const b of bookmarks) {
      results.push({
        title: b.title,
        url: b.url,
        description: "Bookmark",
        favicon: null,
        kind: "bookmark",
      });
    }

    const history = stmt<
      { url: string; title: string; visit_count: number },
      [string, string, string, number]
    >(
      `SELECT url, title, visit_count FROM history
       WHERE profile_id = ? AND (title LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\')
       ORDER BY visit_count DESC, visited_at DESC LIMIT ?`,
    ).all(ctx.profileId, like, like, limit);
    for (const h of history) {
      results.push({
        title: h.title || displayHost(h.url),
        url: h.url,
        description: `Visited ${h.visit_count} time${h.visit_count === 1 ? "" : "s"}`,
        favicon: null,
        kind: "history",
      });
    }

    // Never turn an internal address into a search-engine result.
    if (cls.kind !== "internal") {
      results.push({
        title: `Search for "${q}"`,
        url: buildSearch(q, settings.searchEngine),
        description: `${settings.searchEngine} search`,
        favicon: null,
        kind: "engine",
      });
    }

    return results.slice(0, limit + 4);
  });
}

/* ============================== workspaces ============================== */

type WorkspaceRow = {
  id: string;
  profile_id: string;
  name: string;
  color: string;
  icon: string | null;
  is_pinned: number;
  position: number;
  created_at: number;
  updated_at: number;
};

const toWorkspace = (r: WorkspaceRow) => ({
  id: r.id,
  profileId: r.profile_id,
  name: r.name,
  color: r.color,
  icon: r.icon,
  tabIds: [] as string[],
  activeTabId: null as string | null,
  isPinned: r.is_pinned === 1,
  position: r.position,
  createdAt: fromTs(r.created_at),
  updatedAt: fromTs(r.updated_at),
});

const SELECT_WORKSPACE = "SELECT * FROM workspaces";
const SELECT_WORKSPACE_BY_ID = `${SELECT_WORKSPACE} WHERE id = ?`;

export function registerWorkspaceHandlers(): void {
  registerIpc("workspaces:list", (_e, input) =>
    stmt<WorkspaceRow, [string]>(
      `${SELECT_WORKSPACE} WHERE profile_id = ? ORDER BY position`,
    )
      .all(input.profileId)
      .map(toWorkspace),
  );

  registerIpc("workspaces:create", (_e, input) => {
    const id = randomId("ws");
    const now = toTs(new Date());
    const row = stmt<{ n: number | null }, [string]>(
      "SELECT MAX(position) AS n FROM workspaces WHERE profile_id = ?",
    ).get(input.profileId);
    const pos = input.position ?? (row?.n ?? -1) + 1;

    stmt<unknown, [string, string, string, string, number, number, number]>(
      `INSERT INTO workspaces (id, profile_id, name, color, icon, is_pinned, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, 0, ?, ?, ?)`,
    ).run(id, input.profileId, input.name, input.color ?? "#00e676", pos, now, now);

    return toWorkspace(stmt<WorkspaceRow, [string]>(SELECT_WORKSPACE_BY_ID).get(id)!);
  });

  registerIpc("workspaces:update", (_e, input) => {
    const cur = stmt<WorkspaceRow, [string]>(SELECT_WORKSPACE_BY_ID).get(input.workspaceId);
    if (!cur) throw new Error(`Unknown workspace: ${input.workspaceId}`);

    stmt<unknown, [string, string, string | null, number, number, string]>(
      "UPDATE workspaces SET name = ?, color = ?, icon = ?, is_pinned = ?, updated_at = ? WHERE id = ?",
    ).run(
      input.patch.name ?? cur.name,
      input.patch.color ?? cur.color,
      input.patch.icon !== undefined ? input.patch.icon : cur.icon,
      input.patch.isPinned !== undefined ? (input.patch.isPinned ? 1 : 0) : cur.is_pinned,
      toTs(new Date()),
      input.workspaceId,
    );

    const ws = toWorkspace(
      stmt<WorkspaceRow, [string]>(SELECT_WORKSPACE_BY_ID).get(input.workspaceId)!,
    );
    emit("workspaces:onSwitched", ws);
    return ws;
  });

  registerIpc("workspaces:switch", (event, input) => {
    const row = stmt<WorkspaceRow, [string]>(SELECT_WORKSPACE_BY_ID).get(input.workspaceId);
    if (!row) throw new Error(`Unknown workspace: ${input.workspaceId}`);
    const ws = toWorkspace(row);
    const ctl = controllerFor(event.sender.id);
    if (ctl) emit("workspaces:onSwitched", ws, ctl.win.id);
    return ws;
  });

  registerIpc("workspaces:delete", (_e, input) => {
    stmt<unknown, [string]>("DELETE FROM workspaces WHERE id = ?").run(
      input.workspaceId,
    );
  });

  registerIpc("workspaces:reorder", (_e, input) => {
    const upd = stmt<unknown, [number, string, string]>(
      "UPDATE workspaces SET position = ? WHERE id = ? AND profile_id = ?",
    );
    input.order.forEach((id, i) => upd.run(i, id, input.profileId));

    return stmt<WorkspaceRow, [string]>(
      `${SELECT_WORKSPACE} WHERE profile_id = ? ORDER BY position`,
    )
      .all(input.profileId)
      .map(toWorkspace);
  });
}

/* ================================ windows ================================ */

export function registerWindowHandlers(): void {
  registerIpc("windows:create", (event, input) => {
    const { createNexusWindow } =
      require("../browser/window-manager") as typeof import("../browser/window-manager");
    const { bootstrap } = require("../bootstrap") as typeof import("../bootstrap");

    const src = controllerFor(event.sender.id);
    const boot = bootstrap();
    const ctl = createNexusWindow({
      workspaceId: input.workspaceId ?? src?.workspaceId ?? boot.workspaceId,
      profileId: src?.profileId ?? boot.profileId,
      bounds: input.bounds,
    });
    return { windowId: ctl.win.id };
  });

  registerIpc("windows:close", (_e, input) => {
    const { BrowserWindow } = require("electron") as typeof import("electron");
    const win = BrowserWindow.fromId(input.windowId);
    if (!win || win.isDestroyed()) return { closed: false };
    win.close();
    return { closed: true };
  });

  registerIpc("windows:list", () => {
    const { allControllers } =
      require("../browser/window-manager") as typeof import("../browser/window-manager");

    /*
     * Resolve the workspace name here rather than in the renderer.
     *
     * Main owns the database, so it is the only place that can turn a
     * workspace id into something a person recognises. Making the renderer do
     * it would mean it needed the profile id and a second round trip for every
     * window, and the window manager would show raw ids.
     */
    const nameOf = (workspaceId: string): string | null => {
      try {
        const row = stmt<{ name: string }, [string]>(
          "SELECT name FROM workspaces WHERE id = ?",
        ).get(workspaceId);
        return row?.name ?? null;
      } catch {
        return null;
      }
    };

    return allControllers().map((c) => ({
      windowId: c.win.id,
      workspaceId: c.workspaceId,
      workspaceName: nameOf(c.workspaceId),
      focused: c.win.isFocused(),
    }));
  });

  // The chrome is frameless, so these three are the only way to drive the
  // window - without them the titlebar buttons do nothing at all.
  registerIpc("windows:minimize", (event) => {
    controllerFor(event.sender.id)?.win.minimize();
  });

  registerIpc("windows:toggleMaximize", (event) => {
    const win = controllerFor(event.sender.id)?.win;
    if (!win || win.isDestroyed()) {
      return { maximized: false, fullScreen: false, focused: false };
    }
    if (win.isFullScreen()) {
      win.setFullScreen(false);
    } else if (win.isMaximized()) {
      win.unmaximize();
    } else {
      win.maximize();
    }
    return {
      maximized: win.isMaximized(),
      fullScreen: win.isFullScreen(),
      focused: win.isFocused(),
    };
  });

  registerIpc("windows:focus", (_e, input) => {
    const { BrowserWindow } = require("electron") as typeof import("electron");
    const win = BrowserWindow.fromId(input.windowId);
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  registerIpc("windows:tile", () => {
    const { screen } = require("electron") as typeof import("electron");
    const { allControllers } = require("../browser/window-manager") as typeof import("../browser/window-manager");
    const wins = allControllers().map((c) => c.win).filter((w) => !w.isDestroyed() && w.isVisible());
    if (wins.length === 0) return;
    const area = screen.getPrimaryDisplay().workArea;
    const cols = Math.ceil(Math.sqrt(wins.length));
    const rows = Math.ceil(wins.length / cols);
    const cellW = Math.floor(area.width / cols);
    const cellH = Math.floor(area.height / rows);
    wins.forEach((win, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      win.setBounds({
        x: area.x + col * cellW,
        y: area.y + row * cellH,
        width: cellW,
        height: cellH,
      });
    });
  });

  registerIpc("windows:cascade", () => {
    const { screen } = require("electron") as typeof import("electron");
    const { allControllers } = require("../browser/window-manager") as typeof import("../browser/window-manager");
    const wins = allControllers().map((c) => c.win).filter((w) => !w.isDestroyed() && w.isVisible());
    if (wins.length === 0) return;
    const area = screen.getPrimaryDisplay().workArea;
    const offsetStep = 30;
    wins.forEach((win, i) => {
      const offset = i * offsetStep;
      const b = win.getBounds();
      const x = Math.min(b.x + offset, area.x + area.width - b.width);
      const y = Math.min(b.y + offset, area.y + area.height - b.height);
      win.setBounds({ x, y, width: b.width, height: b.height });
    });
  });

  /**
   * Snap a window to a screen edge.
   *
   * The edges are the ones a user actually reaches for, and each one is a
   * rectangle of the display's work area rather than a set of magic pixels.
   * "Maximize" is included because a maximised window is the natural
   * "undo" for a snap and people expect it in the same place.
   */
  registerIpc("windows:snap", (event, input) => {
    const { screen } = require("electron") as typeof import("electron");
    const win = controllerFor(event.sender.id)?.win;
    if (!win || win.isDestroyed()) return;

    // A snapped window must be restored first, or setBounds is ignored
    // because the window is still maximised.
    if (win.isMaximized()) win.unmaximize();
    if (win.isMinimized()) win.restore();

    const area = screen.getDisplayMatching(win.getBounds()).workArea;
    const halfW = Math.floor(area.width / 2);
    const halfH = Math.floor(area.height / 2);

    switch (input.edge) {
      case "left":
        win.setBounds({ x: area.x, y: area.y, width: halfW, height: area.height });
        break;
      case "right":
        win.setBounds({
          x: area.x + halfW,
          y: area.y,
          width: area.width - halfW,
          height: area.height,
        });
        break;
      case "top":
        win.setBounds({ x: area.x, y: area.y, width: area.width, height: halfH });
        break;
      case "bottom":
        win.setBounds({
          x: area.x,
          y: area.y + halfH,
          width: area.width,
          height: area.height - halfH,
        });
        break;
      case "maximize":
        win.maximize();
        break;
    }
  });
}

export { NEW_TAB_URL };
