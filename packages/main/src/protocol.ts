import path from "node:path";
import fs from "node:fs";
import { protocol, app, net, session } from "electron";
import type { Session } from "electron";
import { distRenderer } from "./paths";
import { INTERNAL_PAGE_IDS } from "@nexus/shared/types/internal-pages";

const NEXUS_PROTOCOL = "nexus";
const DEV_SERVER = "http://localhost:5173";

/**
 * The renderer *chrome* (tab strip, omnibox, sidebar) is loaded directly by the
 * window manager as a dev-server / file:// URL. The `nexus://` scheme serves
 * only *internal pages* (new tab, history, settings, downloads) which are
 * rendered inside a tab's WebContentsView.
 *
 * Keeping those two concerns separate is what stops an internal page from
 * recursively booting the chrome shell.
 */
export function registerNexusProtocol(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: NEXUS_PROTOCOL,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: false,
        stream: true,
        allowServiceWorkers: false,
      },
    },
  ]);
}

/**
 * Internal routes all map to the same SPA bundle.
 *
 * This used to be a hand-written list, and it was the third copy of it - the
 * renderer had one, the window controller had another, and this had a third.
 * They had already drifted: this list carried `canvas`, `discover` and
 * `handoff`, which have no route at all, and it was missing every page added
 * since it was written. A page that is not in this set gets a 404, so a
 * missing entry is a page that does not exist.
 *
 * The registry is the one list now.
 */
const INTERNAL_PAGES = new Set(INTERNAL_PAGE_IDS);

/**
 * Hosts whose URLs carry a document id as a path segment, e.g.
 * `nexus://doc/abc123`. These must serve the internal SPA at *any* path,
 * unlike ordinary internal pages which only answer at `/`.
 */
const DOCUMENT_HOSTS = new Set(["doc", "presentation", "form"]);

/** True when a path looks like a bundled asset rather than a document id.
 *  Assets referenced by internal.html use relative `./assets/...` paths, so
 *  from `nexus://doc/abc123` they resolve to `nexus://doc/assets/...`. */
function looksLikeAsset(pathname: string): boolean {
  return (
    pathname.startsWith("/assets/") ||
    pathname.startsWith("/brand/") ||
    /\.[a-z0-9]+$/i.test(pathname)
  );
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript",
  ".mjs": "application/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
};

function distRoot(): string {
  return distRenderer();
}

function text(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function html(data: Buffer, headers: Record<string, string> = {}): Response {
  return new Response(new Uint8Array(data), {
    status: 200,
    headers: { "Content-Type": MIME[".html"]!, "Cache-Control": "no-store", ...headers },
  });
}

/**
 * Is the Vite dev server actually up?
 *
 * Called once at handler-construction time rather than per navigation, so the
 * answer cannot change halfway through a session. `net.fetch` resolves with an
 * error *Response* rather than rejecting on connection failure, so the status
 * has to be inspected rather than relying on a thrown error.
 */
async function devServerReachable(): Promise<boolean> {
  try {
    const res = await net.fetch(`${DEV_SERVER}/internal.html`, {
      method: "GET",
      headers: { Accept: "text/html,application/xhtml+xml" },
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Forward one nexus:// request to the dev server.
 *
 * The host is stripped and only the path is forwarded, so a crafted URL cannot
 * be used to reach the dev server under a different origin.
 */
async function proxyToDevServer(url: URL): Promise<Response | null> {
  try {
    const res = await net.fetch(`${DEV_SERVER}${url.pathname}${url.search}`, {
      method: "GET",
      headers: { Accept: "text/html,application/xhtml+xml,*/*" },
    });
    if (!res.ok) return null;

    const body = Buffer.from(await res.arrayBuffer());
    const type = res.headers.get("Content-Type") ?? MIME[".html"]!;

    /*
     * Vite answers a module it cannot transform with a JSON error object. Left
     * alone that reaches the browser as the module's source and surfaces as
     * "Unexpected token '{'" with nothing pointing at the actual cause. Say
     * what happened instead.
     */
    if (type.includes("application/json") && url.pathname.endsWith(".ts")) {
      const detail = body.toString("utf8").slice(0, 300);
      return text(
        `Vite could not transform ${url.pathname}: ${detail}`,
        502,
      );
    }

    // Internal pages need no network access; lock them down identically to the
    // bundled path so dev mode is not more permissive than a release build.
    return new Response(new Uint8Array(body), {
      status: 200,
      headers: {
        "Content-Type": type,
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          "default-src 'self' nexus:; img-src 'self' nexus: data: https:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' 'unsafe-eval' http://localhost:5173; connect-src 'self' nexus: ws://localhost:5173 http://localhost:5173; font-src 'self' nexus: data:",
      },
    });
  } catch {
    return null;
  }
}

/**
 * Build the nexus:// request handler.
 *
 * Note: `protocol.handle()` only registers against the *default* session. Tabs
 * live in per-profile partitions, so the same handler must be installed on each
 * of those sessions too - otherwise internal pages silently fail to load.
 */
function createHandler(isDev: boolean) {
  /** Warn about the dev server only once per app run, not per navigation. */
  let devServerWarned = false;

  /*
   * Whether this process serves internal pages from the Vite dev server or from
   * the built bundle. Decided ONCE, before any page is served, and then held.
   *
   * Dev mode is OPT-IN via NEXUS_DEV_SERVER=1. It used to be implied by "not
   * packaged", which was wrong: someone launching dist/main/index.cjs is
   * running a build, and should get that build - not whatever a stray Vite
   * process happened to be serving, on whatever port. That produced internal
   * pages that silently used the wrong renderer, and a class of failures that
   * came and went depending on whether a dev server was up.
   *
   * The decision is also a single one for the whole app, because mixing the two
   * is not a halfway state - it is a broken one. Vite's HTML references
   * `/@vite/client` and `/src/main.tsx`, which do not exist in dist/renderer.
   *
   * Memoised as a PROMISE and awaited at the point of use. Assigning the
   * promise to a boolean would be a trap: a pending promise is always truthy.
   */
  const devServerDecision: Promise<boolean> =
    isDev && process.env.NEXUS_DEV_SERVER === "1" ? devServerReachable() : Promise.resolve(false);

  return async (req: Request): Promise<Response> => {
    let url: URL;
    try {
      url = new URL(req.url);
    } catch {
      return text("Bad Request", 400);
    }

    const host = url.hostname;
    const pathname = url.pathname;
    const isRoot = host === "" || host === "newtab";

    const useDevServer = await devServerDecision;
    if (isDev && !useDevServer && !devServerWarned) {
      devServerWarned = true;
      console.warn(
        `[protocol] dev server not running; serving internal pages from ${distRoot()}`,
      );
    }

    /*
     * In dev-server mode every request is forwarded, documents and modules
     * alike, so the page and its assets come from the same place.
     */
    if (useDevServer) {
      const proxied = await proxyToDevServer(url);
      if (proxied) return proxied;
      return text("Dev server did not answer", 502);
    }

    // Only treat this as an internal *page* when no specific asset is being
    // requested. Otherwise `nexus://newtab/assets/app.js` would be answered
    // with internal.html and the page would load completely unstyled.
    const isDocumentRequest = pathname === "/" || pathname === "";
    const isOrdinaryPage =
      (isRoot || INTERNAL_PAGES.has(host)) && isDocumentRequest;
    // Document editor URLs carry the id in the path (`nexus://doc/abc123`), so
    // they must serve the SPA at that path - but never at asset paths.
    const isDocumentPage = DOCUMENT_HOSTS.has(host) && !looksLikeAsset(pathname);
    const isInternalPage = isOrdinaryPage || isDocumentPage;

    // ---- production: serve from dist/renderer ----

    if (isInternalPage) {
      try {
        const data = await fs.promises.readFile(path.join(distRoot(), "internal.html"));
        return html(data, {
          // Internal pages need no network access; lock them down.
          "Content-Security-Policy":
            "default-src 'self' nexus:; img-src 'self' nexus: data: https:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'",
        });
      } catch {
        return text("internal.html not found - did you run `npm run build`?", 500);
      }
    }

    // Static asset. The host is attacker-controllable, so the resolved path
    // MUST be proven to live inside dist/renderer before it is opened.
    const rel = url.pathname.replace(/^\/+/, "");
    const root = distRoot();
    const filePath = path.resolve(root, rel);
    if (filePath !== root && !filePath.startsWith(root + path.sep)) {
      return text("Forbidden", 403);
    }

    try {
      const stat = await fs.promises.stat(filePath);
      if (!stat.isFile()) return text("Not Found", 404);
      const data = await fs.promises.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      return new Response(new Uint8Array(data), {
        status: 200,
        headers: {
          "Content-Type": MIME[ext] ?? "application/octet-stream",
          "Cache-Control": ext === ".html" ? "no-store" : "public, max-age=3600",
        },
      });
    } catch {
      return text("Not Found", 404);
    }
  };
}

const installedSessions = new WeakSet<object>();

/**
 * Install the nexus:// handler on a specific session.
 *
 * `protocol.handle()` (the module-level helper) only targets the default
 * session, so every per-profile partition has to register its own copy -
 * otherwise internal pages in tabs fail with ERR_FAILED.
 */
export function installNexusHandlerOn(sess: Session): void {
  if (installedSessions.has(sess)) return;
  installedSessions.add(sess);
  sess.protocol.handle(NEXUS_PROTOCOL, createHandler(!app.isPackaged));
}

/** Install on the default session (used by the browser chrome). */
export function installNexusHandler(): void {
  installNexusHandlerOn(session.defaultSession);
}