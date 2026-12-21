import { shell } from "electron";
import type { NexusWindow } from "./window-controller";
import { blockedNavigationReason } from "./navigation";
import { emit } from "../ipc-registry";

/** Schemes we are willing to hand to the OS default handler. */
const OS_ALLOWED = new Set(["http:", "https:", "mailto:", "tel:", "sms:"]);

/**
 * The single choke point for "open this outside the browser". Every handler
 * funnels through here so the allow-list cannot be bypassed by a rogue page.
 */
export async function openExternal(url: string): Promise<boolean> {
  if (!url) return false;
  let scheme = "";
  try {
    scheme = new URL(url).protocol;
  } catch {
    return false;
  }
  if (!OS_ALLOWED.has(scheme)) return false;
  await shell.openExternal(url);
  return true;
}

/**
 * window.open / target=_blank from a page. Internal pages open as Nexus tabs;
 * non-navigable targets are handed to the OS if the scheme is allow-listed.
 */
export function handleNewWindow(ctl: NexusWindow, url: string): void {
  if (!url) return;

  if (url.startsWith("nexus://")) {
    ctl.createTab({ url, active: true });
    return;
  }

  const scheme = (() => {
    try {
      return new URL(url).protocol;
    } catch {
      return "";
    }
  })();

  if (scheme === "http:" || scheme === "https:") {
    ctl.createTab({ url, active: true });
    return;
  }

  // A scheme we will not open: say so rather than letting the click vanish.
  const reason = blockedNavigationReason(url);
  if (reason) {
    emit("page:onNavigationBlocked", { reason });
    return;
  }
  void openExternal(url);
}