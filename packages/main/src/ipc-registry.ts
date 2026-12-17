import { ipcMain, BrowserWindow, webContents } from "electron";
import type { ZodTypeAny } from "zod";
import { isTrustedIpcSender } from "./services/ipc-trust";
import {
  IpcChannelSchema,
  IpcEventSchema,
  type IpcChannelName,
  type IpcEventName,
  type IpcEventPayload,
  type IpcInput,
  type IpcResult,
} from "@nexus/shared/types/nexus-api";

type Handler<Ch extends IpcChannelName> = (
  event: Electron.IpcMainInvokeEvent,
  input: IpcInput<Ch>,
) => Promise<IpcResult<Ch>> | IpcResult<Ch>;

const registrations = new Map<IpcChannelName, unknown>();
let installed = false;

/**
 * Registers a typed IPC handler.
 *
 * Input is validated on arrival and the result is validated on return, so a
 * handler that returns a malformed payload fails loudly at the boundary
 * instead of corrupting renderer state.
 */
export function registerIpc<Ch extends IpcChannelName>(
  channel: Ch,
  handler: Handler<Ch>,
): void {
  const schema = IpcChannelSchema[channel];
  if (!schema) throw new Error(`Unknown IPC channel: ${channel}`);
  if (registrations.has(channel)) {
    throw new Error(`Duplicate IPC registration for ${channel}`);
  }
  registrations.set(channel, handler);

  const inputSchema = schema.input as ZodTypeAny;
  const resultSchema = schema.result as ZodTypeAny;

  ipcMain.handle(channel, async (event, raw) => {
    /*
     * Validate the sender before the payload.
     *
     * The preload decides what a page is given; this decides what the main
     * process accepts. A subframe of an internal page, or any document that
     * is not one of ours, gets nothing - no matter how well-formed its input.
     */
    if (!isTrustedSender(event)) {
      throw new Error(`[IPC] Refused ${channel}: untrusted sender`);
    }

    const parsed = inputSchema.safeParse(raw);
    if (!parsed.success) {
      throw new TypeError(
        `[IPC] Bad input for ${channel}: ${parsed.error.message}`,
      );
    }
    const result = await (
      handler as unknown as Handler<IpcChannelName>
    )(event, parsed.data as IpcInput<IpcChannelName>);
    const out = resultSchema.safeParse(result);
    if (!out.success) {
      throw new TypeError(
        `[IPC] Bad result for ${channel}: ${out.error.message}`,
      );
    }
    return out.data as unknown;
  });
}

/**
 * BrowserWindow id -> the WebContentsView that renders our chrome UI.
 *
 * The chrome is deliberately NOT the window's own webContents: that stays a
 * blank placeholder document so the window has something to paint before the
 * bundle loads, and so the real UI can live in a session partition of its own.
 *
 * The consequence is that push events cannot be addressed to the window - they
 * would be delivered to that blank document, which has no listener, and every
 * live update would silently never arrive. The chrome view is therefore
 * registered here and `emit` resolves through it.
 */
const chromeTargets = new Map<number, Electron.WebContents>();

export function registerChromeTarget(
  windowId: number,
  wc: Electron.WebContents,
): void {
  chromeTargets.set(windowId, wc);
}

export function forgetChromeTarget(windowId: number): void {
  chromeTargets.delete(windowId);
}

/**
 * Deliver to a window's chrome, falling back to the window itself.
 *
 * The fallback keeps this working for any window that has not registered a
 * chrome view yet (during construction, and in tests that build a bare window).
 */
function deliver(win: BrowserWindow, event: string, data: unknown): boolean {
  const chrome = chromeTargets.get(win.id);
  const wc = chrome && !chrome.isDestroyed() ? chrome : win.webContents;
  if (wc.isDestroyed()) return false;
  wc.send(event, data);
  return true;
}

/**
 * Deliver to the internal pages living in tab views.
 *
 * The chrome is not the only subscriber: the downloads and settings pages run
 * inside a tab's WebContentsView and listen from there. Sending only to the
 * chrome meant their listeners existed and never fired. Only `nexus://`
 * documents are addressed - a remote page must never be handed browser data
 * just because it happens to share a window.
 */
function deliverToInternalPages(event: string, data: unknown): void {
  for (const wc of webContents.getAllWebContents()) {
    try {
      if (wc.isDestroyed()) continue;
      if (!wc.getURL().startsWith("nexus://")) continue;
      wc.send(event, data);
    } catch {
      /* a page going away mid-broadcast must not break the emit */
    }
  }
}

/** Push an event to a specific window (or all of them). */
export function emit<Ev extends IpcEventName>(
  event: Ev,
  payload: IpcEventPayload<Ev>,
  target?: BrowserWindow | number,
): void {
  const schema = IpcEventSchema[event];
  if (!schema) throw new Error(`Unknown IPC event: ${event}`);

  const parsed = (schema.payload as ZodTypeAny).safeParse(payload);
  if (!parsed.success) {
    throw new TypeError(
      `[IPC] Bad event payload for ${event}: ${parsed.error.message}`,
    );
  }

  const win =
    typeof target === "number"
      ? BrowserWindow.fromId(target)
      : target ?? null;

  if (win && !win.isDestroyed()) {
    deliver(win, event, parsed.data);
  } else {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) deliver(w, event, parsed.data);
    }
  }

  deliverToInternalPages(event, parsed.data);
}

/**
 * Is this invoke event from a document we trust?
 *
 * The chrome is matched by WebContents id against the registered targets -
 * never by URL - because in development it is served over http. Internal pages
 * are matched by their `nexus://` URL, which only our own protocol handler can
 * produce.
 */
function isTrustedSender(event: Electron.IpcMainInvokeEvent): boolean {
  let isChromeTarget = false;
  for (const wc of chromeTargets.values()) {
    if (!wc.isDestroyed() && wc.id === event.sender.id) {
      isChromeTarget = true;
      break;
    }
  }

  const frame = event.senderFrame;
  return isTrustedIpcSender({
    url: frame?.url ?? "",
    isMainFrame: !!frame && frame === event.sender.mainFrame,
    isChromeTarget,
  });
}

export function installedOnce(): void {
  if (installed) return;
  installed = true;
}

export function registeredChannels(): IpcChannelName[] {
  return [...registrations.keys()];
}
