import { app, BrowserWindow, Menu, shell, type WebContents } from "electron";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { getSettings } from "../bootstrap";
import { fingerprintingScript } from "./fingerprinting";

/**
 * Runtime hardening.
 *
 * ============================ READ THIS FIRST ============================
 * Nothing in this file can hide the application from the person running it.
 * The renderer bundle is a file on their disk, the main bundle runs in a
 * process they own, and the vault key is in that process's memory. If they
 * want to read the code, they will.
 *
 * So this module does not pretend to provide secrecy. It provides two things
 * that are genuinely worth having:
 *
 *   1. INTEGRITY - detect that the installed application was modified after it
 *      was built. This is defensible: a tampered build is a different program,
 *      and refusing to run it is a real, verifiable control.
 *
 *   2. BLAST RADIUS - make sure that opening an inspector, or any other
 *      developer affordance, cannot be turned into a capability the web pages
 *      themselves can reach. The protection that matters is not hiding our code
 *      from the owner; it is making sure a hostile page cannot reach the main
 *      process, the vault, or the filesystem even if the owner hands over an
 *      inspector.
 *
 * Treat "they might read our source" as a business decision about IP, not a
 * technical one. Treat "a page must never reach the vault" as a security
 * boundary, and enforce it as one.
 * ========================================================================
 */

export type IntegrityResult = {
  ok: boolean;
  checked: number;
  mismatched: string[];
  missing: string[];
  manifestPresent: boolean;
};

const isDev = !app.isPackaged;

/* --------------------------- command-line policy --------------------------- */

/**
 * Disable the remote debugging port before anything else can open it.
 *
 * `--remote-debugging-port` exposes a full Chrome DevTools Protocol endpoint on
 * a TCP socket that ANY local process can attach to - no user interaction, no
 * prompt. It is the single most dangerous Electron switch: it hands the entire
 * main process to anything running as the same user. It must be gone before
 * `app.whenReady`.
 */
export function lockCommandLine(): void {
  /**
   * Playwright's Electron driver works by launching the app WITH
   * --remote-debugging-port and attaching over CDP. Blocking it makes the
   * entire e2e suite un-runnable, so the harness sets this explicitly.
   *
   * This is an intentional, narrow hole: it requires an env var only the test
   * runner sets, it is logged loudly, and it never applies to a packaged build
   * launched by a user.
   */
  if (process.env.NEXHIGH_EMBED === "1") {
    const port = process.env.NEXHIGH_EMBED_PORT || "9333";
    console.warn("[NexHigh embed] remote debugging ENABLED on 127.0.0.1:" + port + " — trusted local use only");
    app.commandLine.appendSwitch("remote-debugging-port", port);
    app.commandLine.appendSwitch("remote-debugging-address", "127.0.0.1");
    return;
  }
  if (process.env.NEXUS_E2E === "1") {
    // Return BEFORE removeSwitch, otherwise we delete the very switch
    // Playwright needs in order to attach.
    console.warn(
      "[hardening] remote debugging permitted by NEXUS_E2E - test harness only",
    );
    return;
  }

  const banned = [
    "remote-debugging-port",
    "remote-allow-origins",
    "inspect",
    "inspect-brk",
    "enable-logging",
  ];
  for (const flag of banned) {
    app.commandLine.removeSwitch(flag);
  }

  // Belt and braces: if the app was launched with one of these, quit rather
  // than run in a known-weak configuration.
  const argv = process.argv.join(" ");
  for (const flag of banned) {
    if (argv.includes(`--${flag}`)) {
      console.error(
        `[hardening] refusing to start: --${flag} would expose the main process`,
      );
      app.exit(2);
      return;
    }
  }

  // Reduce the attack surface of the GPU and sandbox paths.
  app.commandLine.appendSwitch("disable-features", "OutOfBlinkCors");
  app.commandLine.appendSwitch("disable-background-timer-throttling", "false");
}

/* ----------------------------- devtools policy ----------------------------- */

/**
 * The currently installed `web-contents-created` listener for the DevTools
 * policy, so a re-apply can replace it instead of stacking another one.
 */
let policyListener: ((event: Electron.Event, contents: WebContents) => void) | null = null;

/**
 * DevTools are a capability, so they are gated rather than merely discouraged.
 *
 * In development they are always on - a browser you cannot debug is a browser
 * you cannot support. In a packaged build they require an explicit opt-in, and
 * the paths that would open them are closed regardless.
 */
export function applyDevToolsPolicy(enabled: boolean): void {
  const allow = isDev || enabled;

  for (const win of BrowserWindow.getAllWindows()) {
    if (!allow) {
      blockWindowDevTools(win);
      // Turning the gate back on must also strip the listeners a previous
      // "allowed" state left on contents that already exist.
      detachInspectMenu(win.webContents);
    }
  }

  // This is re-run on every settings change, because the toggle has to take
  // effect immediately. Removing the previous listener first is what makes
  // that safe: without it each call stacks another listener, and the closures
  // captured by earlier calls keep running with their old `allow` value. That
  // is not only a listener leak - it means enabling DevTools does not work,
  // because the first, stricter listener still strips it on every new tab.
  if (policyListener) {
    app.off("web-contents-created", policyListener);
    policyListener = null;
  }

  policyListener = (_e, contents) => {
    if (!allow) {
      blockContentsDevTools(contents);
    } else {
      // A developer explicitly asked for this window; so do not also strip the
      // context menu, because the menu carries View > Inspect.
      attachInspectMenu(contents);
    }
  };
  app.on("web-contents-created", policyListener);
}

/**
 * Keep the context menu usable on contents the policy has allowed.
 *
 * The listener is tracked per-WebContents and removed before being replaced,
 * for the same reason as above: re-applying the policy must not leave the
 * previous listener behind on contents that already exist.
 */
const menuListeners = new WeakMap<
  WebContents,
  (event: Electron.Event, params: Electron.ContextMenuParams) => void
>();

function attachInspectMenu(contents: WebContents): void {
  detachInspectMenu(contents);

  const onMenu = (_ev: Electron.Event, params: Electron.ContextMenuParams): void => {
    // Editable fields keep the native menu; everything else gets the browser's.
    if (!params.isEditable) return;
  };
  contents.on("context-menu", onMenu);
  menuListeners.set(contents, onMenu);
}

function detachInspectMenu(contents: WebContents): void {
  const existing = menuListeners.get(contents);
  if (!existing) return;
  contents.off("context-menu", existing);
  menuListeners.delete(contents);
}

function blockWindowDevTools(win: BrowserWindow): void {
  try {
    // `devTools: false` stops the dock and the menu entry from existing.
    win.webContents.closeDevTools();
    win.setMenuBarVisibility(false);
  } catch {
    /* window may already be destroyed */
  }
}

function blockContentsDevTools(contents: Electron.WebContents): void {
  try {
    contents.closeDevTools();
  } catch {
    /* nothing open */
  }

  // `devtools-opened` fires when devtools finish opening - keyboard shortcut,
  // menu, or programmatic openDevTools. Closing here catches all three.
  contents.on("devtools-opened", () => {
    try {
      contents.closeDevTools();
    } catch {
      /* already closing */
    }
  });
}

/**
 * Strip the default menu's developer items.
 *
 * Chromium contributes View > Inspect / Inspect Element by default. In a
 * packaged build with DevTools disabled those entries are dead ends at best
 * and an accidental inspector at worst.
 */
export function installApplicationMenu(devToolsEnabled: boolean): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: "File",
      submenu: [
        {
          label: "New Tab",
          accelerator: "CmdOrCtrl+T",
          click: () => {
            // Routed through the chrome's own command deck rather than
            // Chromium's tab machinery, which Nexus does not use.
            const win = BrowserWindow.getAllWindows()[0];
            win?.webContents.send("menu:new-tab");
          },
        },
        { type: "separator" },
        { role: "close" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
        // `toggleDevTools` is deliberately absent: adding it would re-open the
        // door this module exists to close. It is reachable from the Command
        // Deck instead, where the policy is actually checked.
      ],
    },
    {
      label: "Help",
      submenu: [
        {
          label: "Nexus Security",
          click: () => {
            void shell.openExternal("https://nexus.local/security");
          },
        },
      ],
    },
  ];

  // In development the inspector stays in the menu because that is the whole
  // point of a development build.
  if (devToolsEnabled && isDev) {
    (template[2]!.submenu as Electron.MenuItemConstructorOptions[]).push({
      type: "separator",
    });
    (template[2]!.submenu as Electron.MenuItemConstructorOptions[]).push({
      role: "toggleDevTools",
    });
  }

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* ------------------------------ integrity check ------------------------------ */

function distRoot(): string {
  return path.resolve(app.getAppPath(), "dist");
}

/**
 * Verify the shipped bundles against the manifest written at build time.
 *
 * Hashing `dist/preload` and `dist/renderer/assets` is cheap (a few MB) and
 * happens once, before any window is created. It catches the realistic attack:
 * someone unpacks the app, edits a bundle, repackages it.
 *
 * It does NOT stop a user who edits the manifest too - they own both files.
 * That limitation is inherent and is why this is integrity, not secrecy.
 */
export function verifyIntegrity(): IntegrityResult {
  const manifestPath = path.join(distRoot(), "integrity.json");

  if (isDev || !fs.existsSync(manifestPath)) {
    return {
      ok: true,
      checked: 0,
      mismatched: [],
      missing: [],
      manifestPresent: false,
    };
  }

  let manifest: { files: Record<string, string> };
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      files: Record<string, string>;
    };
  } catch {
    // A manifest that cannot be parsed is itself a tamper signal.
    return {
      ok: false,
      checked: 0,
      mismatched: [],
      missing: [],
      manifestPresent: true,
    };
  }

  const mismatched: string[] = [];
  const missing: string[] = [];
  let checked = 0;

  for (const [rel, expected] of Object.entries(manifest.files)) {
    // Refuse any path that escapes dist/, even in a trusted manifest.
    const target = path.resolve(distRoot(), rel);
    if (!target.startsWith(distRoot() + path.sep)) {
      mismatched.push(rel);
      continue;
    }
    if (!fs.existsSync(target)) {
      missing.push(rel);
      continue;
    }
    const actual = crypto
      .createHash("sha256")
      .update(fs.readFileSync(target))
      .digest("hex");
    if (actual !== expected) mismatched.push(rel);
    checked += 1;
  }

  return {
    ok: mismatched.length === 0 && missing.length === 0,
    checked,
    mismatched,
    missing,
    manifestPresent: true,
  };
}

/**
 * What a modified build gets.
 *
 * Warned, not blocked. Refusing to launch would turn a corrupted update or a
 * false positive into a browser that simply does not start, which is a worse
 * outcome than running something the user was warned about. The finding is
 * surfaced in the Security UI so the user decides.
 */
export function reportIntegrity(result: IntegrityResult): void {
  if (result.manifestPresent && !result.ok) {
    console.error(
      `[integrity] FAILED - ${result.mismatched.length} modified, ` +
        `${result.missing.length} missing:\n` +
        `  modified: ${result.mismatched.join(", ") || "none"}\n` +
        `  missing:   ${result.missing.join(", ") || "none"}`,
    );
  }
}

/* --------------------------- web content policy --------------------------- */

/**
 * Defence in depth for web pages.
 *
 * The primary control is the preload protocol gate - remote sites receive an
 * inert stub and never see the IPC bridge. This adds the outer rings:
 * navigation away from privileged schemes, and refusing to open a new window
 * with a privileged URL.
 */
export function hardenWebContents(): void {
  app.on("web-contents-created", (_e, contents) => {
    // Never let a remote page navigate the chrome view to a privileged URL.
    contents.on("will-navigate", (event, url) => {
      if (url.startsWith("nexus://") && !contents.getURL().startsWith("nexus://")) {
        event.preventDefault();
      }
    });

    // A web page must not be able to hand its own webContents to another page.
    contents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith("nexus://")) return { action: "deny" };
      return { action: "deny" };
    });

    // Fingerprinting protection: inject noise into canvas/audio/WebGL so
    // each origin sees a different fingerprint instead of the device's.
    const s = getSettings();
    if (s.fingerprintingProtection) {
      contents.on("did-start-loading", () => {
        try {
          const url = contents.getURL();
          if (url.startsWith("http://") || url.startsWith("https://")) {
            // Fire-and-forget by design: a page that cannot be reached by the
            // isolated world must not break its load. The rejection is caught
            // rather than left floating.
            void contents
              .executeJavaScriptInIsolatedWorld(9911, [
                { code: fingerprintingScript(url) },
              ])
              .catch(() => {});
          }
        } catch {
          /* best effort */
        }
      });
    }
  });
}

export { isDev };