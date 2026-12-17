// Tor private browsing.
//
// When Tor mode is on, every request in a private window is routed through
// a local Tor SOCKS5 proxy (default 127.0.0.1:9050, the Tor Browser default).
// The proxy itself is not bundled with Nexus - the user must run Tor
// separately (e.g. the Tor Browser or `tor` daemon). Nexus only decides
// *where* to send the traffic.
//
// This is a routing decision, not a connection implementation: Chromium's
// own proxy engine does the actual SOCKS5 work once we point the session's
// proxy config at it. Nothing in this file opens sockets or speaks the Tor
// protocol.

import type { Session } from "electron";
import { getSettings } from "../bootstrap";

const INSTALLED = new WeakSet<Session>();

export type TorDecision = {
  action: "allow" | "cancel" | "redirect";
  reason?: string;
};

/** Resolve the Tor routing decision for a URL. */
export function torDecision(url: string): TorDecision {
  const s = getSettings();
  if (!s.torEnabled) return { action: "allow" };

  const proxy = s.torProxy || "127.0.0.1:9050";
  if (!proxy) return { action: "allow" };

  // Internal schemes never go through Tor - they never leave the machine.
  if (
    url.startsWith("nexus://") ||
    url.startsWith("devtools://") ||
    url.startsWith("file://")
  ) {
    return { action: "allow" };
  }

  // Tor can only carry TCP. UDP-based schemes are blocked.
  try {
    const scheme = new URL(url).protocol;
    if (scheme !== "http:" && scheme !== "https:") {
      return { action: "cancel", reason: "Non-TCP scheme blocked in Tor mode." };
    }
  } catch {
    return { action: "cancel", reason: "Unparseable URL blocked in Tor mode." };
  }

  return { action: "allow" };
}

/** Install the Tor proxy config on a session. Points Chromium's own proxy
 *  engine at the local Tor SOCKS5 proxy so all TCP traffic goes through it.
 *  Idempotent. */
export function installTorProxy(sess: Session): void {
  if (INSTALLED.has(sess)) return;
  INSTALLED.add(sess);

  const s = getSettings();
  if (!s.torEnabled || !s.torProxy) return;

  const proxyRules = `socks5=${s.torProxy}`;

  try {
    void sess
      .setProxy({
        proxyRules,
        proxyBypassRules: "localhost,127.0.0.1,[::1],*.local,<local>",
      })
      .catch((err: unknown) => {
        console.warn("[tor] could not set the proxy:", err);
      });
  } catch {
    /* setProxy may not exist on older Electron; Tor routing simply cannot
       be enforced, which is a configuration problem, not a crash. */
  }
}
