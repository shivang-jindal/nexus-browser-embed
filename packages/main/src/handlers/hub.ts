import { registerIpc } from "../ipc-registry";
import { randomId } from "@nexus/shared/utils/id";
import { getSettings } from "../bootstrap";
import { getDb, stmt, toTs } from "../db";
import { app } from "electron";
import os from "node:os";
import {
  initStoreSchema,
  listStoreApps,
  installStoreApp,
  uninstallStoreApp,
  launchStoreApp,
} from "../services/store";
import { clearRequestLog, getRequestLog } from "../services/request-policy";
import type { PinnedLink } from "@nexus/shared/types/browser";
import type { Session } from "electron";

/* ============================ developer pages ============================ */

/**
 * The `chrome://version` and `chrome://gpu` equivalents.
 *
 * Chromium's own pages read the browser process's internals, which do not
 * exist in a browser built on Electron. These are built from Electron's
 * public API instead, so they report the truth about THIS browser rather
 * than being a page that says "unavailable".
 */
export function registerDeveloperPageHandlers(): void {
  registerIpc("system:version", () => ({
    app: app.getVersion(),
    electron: process.versions.electron ?? "",
    chrome: process.versions.chrome ?? "",
    node: process.versions.node,
    v8: process.versions.v8,
    platform: `${os.platform()} ${os.release()}`,
    arch: os.arch(),
    release: os.release(),
    locale: app.getLocale(),
    userAgent: `${app.getName()}/${app.getVersion()} Chrome/${process.versions.chrome ?? "?"}`,
  }));

  registerIpc("system:gpu", async () => {
    const features = app.getGPUFeatureStatus() as unknown as Record<string, string>;

    /*
      getGPUInfo can throw on machines with no usable driver, and it can be
      slow the first time because it initialises the GPU. Neither should
      take the page down.
    */
    type GpuInfo = {
      vendor?: string;
      renderer?: string;
      device?: string;
      driverVersion?: string;
    };
    let info: GpuInfo | null = null;
    try {
      info = (await app.getGPUInfo("basic")) as GpuInfo;
    } catch {
      info = null;
    }

    return {
      features,
      vendor: info?.vendor ?? null,
      renderer: info?.renderer ?? null,
      device: info?.device ?? null,
      driverVersion: info?.driverVersion ?? null,
      hardwareAcceleration:
        features["gpu_compositing"] === "enabled_hardware" ||
        features["gpu_compositing"] === "enabled",
    };
  });

  registerIpc("net:log", () => getRequestLog());
  registerIpc("net:clearLog", () => {
    clearRequestLog();
  });
}

/* ============================== Nexus Store ============================== */

export function registerStoreHandlers(): void {
  initStoreSchema();

  registerIpc("store:list", () => listStoreApps());

  registerIpc("store:install", (_e, input) => installStoreApp(input.id));
  registerIpc("store:uninstall", (_e, input) => uninstallStoreApp(input.id));

  registerIpc("store:launch", async (_e, input) => {
    const { url } = await launchStoreApp(input.id);
    const { shell } = await import("electron");
    await shell.openExternal(url);
  });
}

/* ============================ pinned rail links ============================ */

type PinnedRow = {
  id: string;
  title: string;
  url: string;
  position: number;
  created_at: number;
};

const toPinned = (r: PinnedRow): PinnedLink => ({
  id: r.id,
  title: r.title,
  url: r.url,
  position: r.position,
});

function initPinnedSchema(): void {
  getDb().exec(
    `CREATE TABLE IF NOT EXISTS pinned_links (
       id TEXT PRIMARY KEY,
       title TEXT NOT NULL,
       url TEXT NOT NULL,
       position INTEGER NOT NULL DEFAULT 0,
       created_at INTEGER NOT NULL
     )`,
  );
}

export function registerPinnedHandlers(): void {
  initPinnedSchema();

  registerIpc("pinned:list", () =>
    stmt<PinnedRow, []>("SELECT * FROM pinned_links ORDER BY position, created_at").all().map(
      toPinned,
    ),
  );

  registerIpc("pinned:add", (_e, input) => {
    const id = randomId("pin");
    const row = stmt<{ n: number | null }, []>(
      "SELECT MAX(position) AS n FROM pinned_links",
    ).get();
    const position = (row?.n ?? -1) + 1;

    stmt<unknown, [string, string, string, number, number]>(
      "INSERT INTO pinned_links (id, title, url, position, created_at) VALUES (?, ?, ?, ?, ?)",
    ).run(id, input.title.trim() || input.url, input.url.trim(), position, toTs(new Date()));

    return toPinned(
      stmt<PinnedRow, [string]>("SELECT * FROM pinned_links WHERE id = ?").get(id)!,
    );
  });

  registerIpc("pinned:remove", (_e, input) => {
    stmt<unknown, [string]>("DELETE FROM pinned_links WHERE id = ?").run(input.id);
  });

  registerIpc("pinned:reorder", (_e, input) => {
    const upd = stmt<unknown, [number, string]>(
      "UPDATE pinned_links SET position = ? WHERE id = ?",
    );
    input.order.forEach((id, i) => upd.run(i, id));
    return stmt<PinnedRow, []>(
      "SELECT * FROM pinned_links ORDER BY position, created_at",
    ).all().map(toPinned);
  });
}

/* ============================= cookie manager ============================= */

/**
 * Group cookies by origin.
 *
 * Chromium's Cookie objects carry a `domain`, not a URL, and `cookies.get({})`
 * with no filter returns the whole jar. Folding by registrable domain is what
 * the user actually wants to act on ("clear example.com"), and it keeps the
 * payload small enough to render without pagination.
 */
async function cookieOrigins(sess: Session): Promise<
  Array<{ origin: string; cookieCount: number; hasPersistent: boolean }>
> {
  const cookies = await sess.cookies.get({});
  const byOrigin = new Map<string, { count: number; persistent: boolean }>();

  for (const c of cookies) {
    const key = (c.domain ?? "").replace(/^\./, "");
    if (!key) continue;
    const entry = byOrigin.get(key) ?? { count: 0, persistent: false };
    entry.count += 1;
    if (c.expirationDate) entry.persistent = true;
    byOrigin.set(key, entry);
  }

  return [...byOrigin.entries()]
    .map(([origin, v]) => ({
      origin,
      cookieCount: v.count,
      hasPersistent: v.persistent,
    }))
    .sort((a, b) => b.cookieCount - a.cookieCount || a.origin.localeCompare(b.origin));
}

export function registerCookieHandlers(ctx: { profileId: string }): void {
  const session = async () => {
    const { sessionForProfile } =
      await import("../browser/window-controller");
    return sessionForProfile(ctx.profileId);
  };

  registerIpc("cookies:origins", async () => cookieOrigins(await session()));

  registerIpc("cookies:clearOrigin", async (_e, input) => {
    const sess = await session();
    const target = input.origin.replace(/^\./, "");

    const cookies = await sess.cookies.get({});
    // `cookies.remove` takes a single name, and it resolves the cookie from the
    // url + path + name triple - so each doomed cookie is removed individually.
    for (const c of cookies) {
      if ((c.domain ?? "").replace(/^\./, "") !== target) continue;
      // Cookies are stored against the scheme they arrived on; https is the
      // safe choice because a secure-only cookie will not match http.
      const url = `${c.secure === false ? "http" : "https"}://${target}${c.path ?? "/"}`;
      try {
        await sess.cookies.remove(url, c.name);
      } catch {
        /* a cookie we cannot address by url is skipped rather than fatal */
      }
    }
    return cookieOrigins(sess);
  });

  registerIpc("cookies:clearAll", async () => {
    const sess = await session();
    await sess.clearStorageData({
      storages: ["cookies", "indexdb", "localstorage", "websql", "serviceworkers"],
    });
    return cookieOrigins(sess);
  });
}

/* ============================== memory panel ============================== */

/**
 * Live process telemetry.
 *
 * `app.getAppMetrics()` is the only source that accounts for *every* Chromium
 * child process, including GPU and utility processes the app never created
 * directly. Renderer count is inferred from the process type so the panel can
 * show where the memory is actually going.
 */
export function registerMemoryHandlers(): void {
  registerIpc("system:memory", (event) => {
    const metrics = app.getAppMetrics();
    const settings = getSettings();

    let privateBytes = 0;
    let workingSet = 0;
    let renderers = 0;

    for (const m of metrics) {
      /*
        Electron reports these in KILOBYTES, not bytes.

        Chromium's ProcessMetrics hands out kilobytes and Electron passes
        them straight through, so the raw number has to be scaled before it
        is called a byte count. It was not, and the memory panel was showing
        every figure 1024 times too small - a 100 MB renderer was reported
        as 0.1 MB, and the whole browser as 0.9 MB.
      */
      privateBytes += (m.memory.privateBytes ?? 0) * 1024;
      workingSet += m.memory.workingSetSize * 1024;
      // "Tab" is Electron's name for a renderer process.
      if (m.type === "Tab") renderers += 1;
    }

    const controller = (() => {
      try {
        const { controllerFor } =
          require("../browser/window-manager") as typeof import("../browser/window-manager");
        return controllerFor(event.sender.id);
      } catch {
        return undefined;
      }
    })();

    const tabs = controller?.listTabs() ?? [];
    const warm = tabs.filter((t) => controller?.getTab(t.id)?.view !== null).length;

    return {
      totalPrivateBytes: privateBytes,
      totalSharedBytes: workingSet,
      processCount: metrics.length,
      rendererCount: renderers,
      openTabs: tabs.length,
      warmRenderers: warm,
      ramCap: settings.ramCap,
      ecoMode: settings.ecoMode,
      systemTotalBytes: os.totalmem(),
      systemFreeBytes: os.freemem(),
    };
  });
}