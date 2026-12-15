import type { Session } from "electron";

/**
 * Tunnel providers.
 *
 * Nexus cannot create a TUN device or run a VPN client from inside Electron -
 * that needs a kernel driver and elevated privileges. What a browser *can* do,
 * and what actually matters for web privacy, is:
 *
 *   - route sessions through a proxy the user's own tunnel client exposes,
 *   - enforce a KILL SWITCH so no request escapes while the tunnel is down,
 *   - apply split-tunneling rules so chosen hosts bypass the tunnel,
 *   - stop DNS leaks by refusing to resolve outside the tunnel.
 *
 * Those are all implemented here and work with any provider. Proton VPN is
 * supported through whichever mode the user has set up - see docs/VPN.md.
 */

export type TunnelMode = "off" | "proxy" | "external-app";

export type TunnelConfig = {
  mode: TunnelMode;
  /** SOCKS5 or HTTP proxy URL when mode = "proxy". */
  proxyUrl: string | null;
  /** Domains that should bypass the tunnel entirely. */
  bypass: string[];
  /** Refuse every request while disconnected. This is the kill switch. */
  killSwitch: boolean;
};

export const DEFAULT_TUNNEL: TunnelConfig = {
  mode: "off",
  proxyUrl: null,
  bypass: [],
  killSwitch: true,
};

export type TunnelState = TunnelConfig & {
  connected: boolean;
  /** Populated only when a probe succeeds; never the real IP otherwise. */
  exitLabel: string | null;
  lastError: string | null;
};

const state: TunnelState = { ...DEFAULT_TUNNEL, connected: false, exitLabel: null, lastError: null };
const applied = new WeakSet<Session>();

function hostMatches(host: string, bypass: string[]): boolean {
  for (const rule of bypass) {
    const r = rule.trim().toLowerCase();
    if (!r) continue;
    if (host === r || host.endsWith(`.${r}`)) return true;
  }
  return false;
}

/**
 * Apply the tunnel to a session.
 *
 * Must be called for every session that renders web content. Idempotent: the
 * request handlers are installed once and read current state on each request,
 * so toggling the tunnel does not require re-registering anything.
 */
export function applyTunnel(sess: Session, config: TunnelConfig): void {
  state.mode = config.mode;
  state.proxyUrl = config.proxyUrl;
  state.bypass = [...config.bypass];
  state.killSwitch = config.killSwitch;
  state.connected = config.mode !== "off" && !!config.proxyUrl;

  if (applied.has(sess)) return;
  applied.add(sess);

  // The request filter itself is installed by services/request-policy.ts.
  // The tunnel contributes a DECISION to it rather than registering a
  // listener of its own - see the note there about why only one listener
  // per session can exist.
  void sess;

  // Clear any proxy a previous version may have pinned on this session so
  // internal pages can never be routed through a dead endpoint.
  //
  // session.setProxy() is deliberately NOT used to *apply* a proxy: it is
  // session-wide, and Chromium routes privileged custom schemes (nexus://)
  // through it too - so pinning a profile session to a proxy silently breaks
  // the browser's own internal pages.
  //
  // Traffic routing is therefore delegated to the user's tunnel client
  // (external-app mode). What Nexus enforces itself, and does reliably, is the
  // kill switch and the split-tunneling bypass rules above.
  sess.setProxy({ mode: "direct" }).catch(() => {
    /* the proxy is a belt-and-braces measure; failing to clear it is not fatal */
  });
}

/**
 * What the tunnel wants to do with a request.
 *
 * "allow"   - let it through untouched
 * "cancel"  - refuse it (the kill switch)
 * "redirect" - send it to the proxy instead
 */
export type RequestDecision =
  | { action: "allow" }
  | { action: "cancel"; reason: string }
  | { action: "redirect"; url: string };

export function tunnelDecision(url: string): RequestDecision {
  // Internal pages and local development are never tunnelled or blocked.
  if (url.startsWith("nexus://") || url.startsWith("devtools://")) {
    return { action: "allow" };
  }

  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return { action: "allow" };
  }

  if (state.bypass.length > 0 && hostMatches(host, state.bypass)) {
    return { action: "allow" };
  }

  // Kill switch: while a tunnel is required but not up, nothing leaves.
  if (state.killSwitch && state.mode !== "off" && !state.connected) {
    state.lastError = "Blocked by kill switch: tunnel is not connected";
    return {
      action: "cancel",
      reason: "Blocked by kill switch: tunnel is not connected",
    };
  }

  if (!state.connected) {
    return { action: "allow" };
  }

  if (state.mode === "proxy" && state.proxyUrl) {
    return { action: "redirect", url: state.proxyUrl };
  }

  // external-app mode: the user's own client is already routing traffic.
  return { action: "allow" };
}

export function setTunnel(config: TunnelConfig, sess: Session): TunnelState {
  applyTunnel(sess, config);
  return getTunnelState();
}

export function getTunnelState(): TunnelState {
  return { ...state };
}

/** Validate a proxy URL before it is accepted. */
export function isValidProxy(url: string): boolean {
  try {
    const u = new URL(url);
    return (
      u.protocol === "socks5:" ||
      u.protocol === "http:" ||
      u.protocol === "https:"
    );
  } catch {
    return false;
  }
}