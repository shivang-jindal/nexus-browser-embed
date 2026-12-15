import { ipcMain, BrowserWindow } from "electron";
import type { ZodTypeAny } from "zod";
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
    return;
  }
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) deliver(w, event, parsed.data);
  }
}

export function installedOnce(): void {
  if (installed) return;
  installed = true;
}

export function registeredChannels(): IpcChannelName[] {
  return [...registrations.keys()];
}
