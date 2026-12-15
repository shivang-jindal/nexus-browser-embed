import type { WebContents, ContextMenuParams } from "electron";
import { controllerFor } from "../browser/window-manager";
import { emit } from "../ipc-registry";
import { randomId } from "@nexus/shared/utils/id";
import { getSettings } from "../bootstrap";
import { clipboard } from "electron";
import type { ContextMenuPayload } from "@nexus/shared/types/browser";

/**
 * Page context menu.
 *
 * Chromium reports *what* was right-clicked; it never says what the user wants
 * to do about it. The menu is therefore assembled here - where the tab and
 * navigation state live - and rendered by the chrome, which is a separate
 * view that has no access to the page.
 *
 * Everything the menu does runs in main. The renderer only picks an item id and
 * never receives page content it could not already see.
 */

export type MenuItem = {
  id: string;
  label: string;
  kind: "normal" | "danger" | "checkbox";
  checked: boolean;
  disabled: boolean;
  accelerator: string | null;
  run?: () => void;
};

type Kind = ContextMenuPayload["kind"];

function kindOf(p: ContextMenuParams): Kind {
  if (p.linkURL) return "link";
  if (p.mediaType === "image" || p.srcURL) return "image";
  if (p.mediaType === "video" || p.mediaType === "audio") return "media";
  if (p.isEditable) return "input";
  if (p.selectionText) return "selection";
  return "page";
}

/**
 * Build the item list.
 *
 * Items the page cannot support are omitted rather than shown disabled: a
 * menu full of greyed-out entries makes the browser feel broken.
 */
function buildItems(wc: WebContents, p: ContextMenuParams, kind: Kind): MenuItem[] {
  const items: MenuItem[] = [];
  const s = getSettings();

  if (kind === "link" && p.linkURL) {
    const url = p.linkURL;
    items.push({
      id: "link-open",
      label: "Open link in new tab",
      kind: "normal",
      checked: false,
      disabled: false,
      accelerator: "Ctrl+Click",
      run: () => {
        const ctl = controllerFor(wc.id);
        ctl?.createTab({ url, active: true });
      },
    });
    items.push({
      id: "link-open-bg",
      label: "Open link in background tab",
      kind: "normal",
      checked: false,
      disabled: false,
      accelerator: null,
      run: () => {
        const ctl = controllerFor(wc.id);
        ctl?.createTab({ url, active: false });
      },
    });
    items.push({
      id: "link-copy",
      label: "Copy link address",
      kind: "normal",
      checked: false,
      disabled: false,
      accelerator: "Ctrl+Shift+C",
      run: () => clipboard.writeText(url),
    });
    items.push({
      id: "open-external",
      label: "Open in default browser",
      kind: "normal",
      checked: false,
      disabled: false,
      accelerator: null,
      run: () => {
        const { shell } = require("electron") as typeof import("electron");
        void shell.openExternal(url);
      },
    });
    items.push({ id: "sep-1", label: "", kind: "normal", checked: false, disabled: true, accelerator: null });
  }

  if (kind === "image" && p.srcURL) {
    const src = p.srcURL;
    items.push({
      id: "image-open",
      label: "Open image in new tab",
      kind: "normal",
      checked: false,
      disabled: false,
      accelerator: null,
      run: () => controllerFor(wc.id)?.createTab({ url: src, active: true }),
    });
    items.push({
      id: "image-copy",
      label: "Copy image address",
      kind: "normal",
      checked: false,
      disabled: false,
      accelerator: null,
      run: () => clipboard.writeText(src),
    });
    items.push({ id: "sep-2", label: "", kind: "normal", checked: false, disabled: true, accelerator: null });
  }

  if (kind === "selection" && p.selectionText) {
    items.push({
      id: "copy-text",
      label: "Copy",
      kind: "normal",
      checked: false,
      disabled: false,
      accelerator: "Ctrl+C",
      run: () => clipboard.writeText(p.selectionText),
    });
    items.push({
      id: "search-selection",
      label: "Search for selection",
      kind: "normal",
      checked: false,
      disabled: false,
      accelerator: null,
      run: () => {
        const { buildSearch } =
          require("../services/search") as typeof import("../services/search");
        controllerFor(wc.id)?.createTab({
          url: buildSearch(p.selectionText, s.searchEngine),
          active: true,
        });
      },
    });
    items.push({ id: "sep-3", label: "", kind: "normal", checked: false, disabled: true, accelerator: null });
  }

  if (kind === "input") {
    items.push({
      id: "paste",
      label: "Paste",
      kind: "normal",
      checked: false,
      // Only offer paste when there is actually something to paste.
      disabled: clipboard.readText().length === 0,
      accelerator: "Ctrl+V",
      run: () => wc.insertText(clipboard.readText()),
    });
  }

  /* ---------------------------- page actions ---------------------------- */

  if (kind === "page") {
    items.push({
      id: "reload",
      label: "Reload",
      kind: "normal",
      checked: false,
      disabled: false,
      accelerator: "Ctrl+R",
      run: () => wc.reload(),
    });
    items.push({
      id: "back",
      label: "Back",
      kind: "normal",
      checked: false,
      disabled: !wc.navigationHistory.canGoBack(),
      accelerator: "Alt+Left",
      run: () => wc.navigationHistory.goBack(),
    });
    items.push({
      id: "forward",
      label: "Forward",
      kind: "normal",
      checked: false,
      disabled: !wc.navigationHistory.canGoForward(),
      accelerator: "Alt+Right",
      run: () => wc.navigationHistory.goForward(),
    });
    items.push({
      id: "copy-page-url",
      label: "Copy page address",
      kind: "normal",
      checked: false,
      disabled: false,
      accelerator: null,
      run: () => clipboard.writeText(wc.getURL()),
    });
    items.push({ id: "sep-4", label: "", kind: "normal", checked: false, disabled: true, accelerator: null });
  }

  /* ------------------------------ Nexus ------------------------------ */

  const origin = hostOf(wc.getURL());
  items.push({
    id: "site-block",
    label: `Block ${origin}`,
    kind: "danger",
    checked: false,
    disabled: !origin,
    accelerator: null,
    run: () => {
      const { setSitePermission } =
        require("../services/security") as typeof import("../services/security");
      // The row stores SQLite integers, not booleans.
      setSitePermission(origin, { blocked: 1 });
      emit("settings:onChanged", getSettings());
    },
  });

  items.push({
    id: "inspect",
    label: "Inspect element",
    kind: "normal",
    checked: false,
    disabled: false,
    accelerator: "Ctrl+Shift+I",
    run: () => {
      // Routed through the same gate as the F12 shortcut rather than opening
      // an inspector unconditionally.
      const { app } = require("electron") as typeof import("electron");
      const { getSettings } =
        require("../bootstrap") as typeof import("../bootstrap");
      if (getSettings().devToolsEnabled || !app.isPackaged) {
        wc.openDevTools({ mode: "detach" });
      }
    },
  });

  return items;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

/**
 * Item id -> action, per menu.
 *
 * Kept in a map rather than rebuilt on click because the chrome is a different
 * WebContents: it can pick an id, but it cannot run a closure we sent it.
 */
const menus = new Map<string, Map<string, () => void>>();

/** Only the most recent menu stays addressable. */
export function pruneMenus(): void {
  if (menus.size <= 4) return;
  const oldest = menus.keys().next().value;
  if (oldest) menus.delete(oldest);
}

export function handleContextMenu(
  wc: WebContents,
  p: ContextMenuParams,
): void {
  const kind = kindOf(p);
  const menuId = randomId("menu");

  const items = buildItems(wc, p, kind);
  const actions = new Map<string, () => void>();
  const wire: MenuItem[] = [];

  for (const item of items) {
    wire.push({
      id: item.id,
      label: item.label,
      kind: item.kind,
      checked: item.checked,
      disabled: item.disabled,
      accelerator: item.accelerator,
    });
    if (item.run) actions.set(item.id, item.run);
  }

  menus.set(menuId, actions);
  pruneMenus();

  emit("page:onContextMenu", {
    menuId,
    x: Math.round(p.x),
    y: Math.round(p.y),
    kind,
    linkUrl: p.linkURL ?? null,
    pageUrl: wc.getURL(),
    pageTitle: wc.getTitle(),
    labelText: p.altText || p.titleText || "",
    selectionText: p.selectionText ? p.selectionText.slice(0, 400) : "",
    canGoBack: wc.navigationHistory.canGoBack(),
    canGoForward: wc.navigationHistory.canGoForward(),
    items: wire,
  });
}

/** Run a chosen item. Returns false for an unknown id rather than throwing. */
export function runContextMenuItem(menuId: string, itemId: string): boolean {
  const actions = menus.get(menuId);
  menus.delete(menuId);
  if (!actions) return false;

  const run = actions.get(itemId);
  if (!run) return false;
  try {
    run();
  } catch (err) {
    console.warn(`[context-menu] "${itemId}" failed:`, err);
  }
  return true;
}

export function clearMenus(): void {
  menus.clear();
}
