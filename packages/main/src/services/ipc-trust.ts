/**
 * Who is allowed to call the IPC surface.
 *
 * The preload already refuses to hand the bridge to third-party pages, but that
 * is a renderer-side gate: it decides what gets *exposed*, not what the main
 * process will *accept*. A page that somehow obtains `ipcRenderer` - a preload
 * bug, an injected script in a trusted document, a subframe of one of our own
 * pages - would otherwise be able to call every channel, including the vault.
 *
 * So the main process checks the sender too. It is deliberately the same rule
 * on both sides: only the main frame of a document we ship may call.
 *
 *   - the chrome UI (loaded from file:// or the dev server) - identified by
 *     the registered chrome WebContents, never by its URL
 *   - our internal `nexus://` pages, which are served from our own bundle
 *
 * Everything else - http(s), data:, a subframe, an unknown frame - is refused.
 */

export type SenderFacts = {
  /** URL of the frame that sent the call. Empty when unknown. */
  url: string;
  /** True only for the top frame of the document. */
  isMainFrame: boolean;
  /** True when the sender is the chrome view registered for a window. */
  isChromeTarget: boolean;
};

export function isTrustedIpcSender(facts: SenderFacts): boolean {
  // A subframe inherits the document's origin but not its trust: an iframe
  // embedded in an internal page must not be able to drive the browser.
  if (!facts.isMainFrame) return false;

  // The chrome is trusted because we know the WebContents, not because of
  // where it happens to be loaded from (file:// in a build, localhost in dev).
  if (facts.isChromeTarget) return true;

  try {
    return new URL(facts.url).protocol === "nexus:";
  } catch {
    return false;
  }
}
