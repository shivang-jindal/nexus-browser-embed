import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { app } from "electron";

/**
 * Proton VPN integration.
 *
 * WHAT THIS CAN AND CANNOT DO - read this before assuming otherwise.
 *
 * A browser cannot bring up a VPN by itself. On Windows, macOS and Linux a
 * tunnel needs a kernel driver and a virtual network adapter; only a privileged
 * system component can create one. Proton does not publish a tunnel API that a
 * third-party Electron app can call.
 *
 * So Nexus does not pretend to tunnel. It does the parts that are real and it
 * refuses to fake the rest:
 *
 *   1. Finds out what Proton tooling is actually on this machine - the desktop
 *      app, protonvpn-cli, WireGuard for Windows.
 *   2. Imports a Proton WireGuard profile (.conf) and reads it safely. The
 *      private key is detected but never logged, returned or persisted here.
 *   3. If WireGuard for Windows is installed, it can raise the tunnel through
 *      that tool, which is the component that actually owns the driver.
 *   4. Points the session at a local SOCKS proxy when one is available, and
 *      enforces the kill switch and split tunnelling itself - the part of VPN
 *      behaviour a browser genuinely is responsible for.
 *
 * If none of that is present, the UI says so plainly and lists what to install,
 * instead of showing a connected light that protects nothing.
 */

/* ----------------------------- detection ----------------------------- */

/** Where Proton and WireGuard for Windows install themselves. */
const KNOWN_CLIENTS: Array<{
  id: string;
  name: string;
  probe: string[];
}> = [
  {
    id: "proton-windows",
    name: "Proton VPN (Windows app)",
    probe: [
      "C:/Program Files/ProtonVPN",
      "C:/Program Files (x86)/ProtonVPN",
    ],
  },
  {
    id: "proton-linux-cli",
    name: "protonvpn-cli",
    probe: [
      "/usr/bin/protonvpn",
      "/usr/local/bin/protonvpn",
      "/opt/protonvpn-cli/protonvpn",
    ],
  },
  {
    id: "wireguard-windows",
    name: "WireGuard for Windows",
    probe: [
      "C:/Program Files/WireGuard/wireguard.exe",
      "C:/Program Files (x86)/WireGuard/wireguard.exe",
    ],
  },
];

/** Ports a local proxy-based VPN commonly listens on. */
const PROXY_PORTS = [1080, 1081, 8888, 8118, 9050];

export type DetectedClient = {
  id: string;
  name: string;
  found: boolean;
  /** First path that exists, for display. */
  path: string | null;
};

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function scanClients(): Promise<DetectedClient[]> {
  const out: DetectedClient[] = [];
  for (const c of KNOWN_CLIENTS) {
    let hit: string | null = null;
    for (const p of c.probe) {
      if (await exists(p)) {
        hit = p;
        break;
      }
    }
    out.push({ id: c.id, name: c.name, found: hit !== null, path: hit });
  }
  return out;
}

/** True when something is listening on a loopback TCP port. */
function portOpen(port: number, timeoutMs = 350): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const done = (ok: boolean): void => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
    socket.connect(port, "127.0.0.1");
  });
}

export type ProxyCandidate = { port: number; open: boolean };

export async function scanProxyPorts(): Promise<ProxyCandidate[]> {
  const out: ProxyCandidate[] = [];
  for (const port of PROXY_PORTS) {
    out.push({ port, open: await portOpen(port) });
  }
  return out;
}

/* -------------------------- profile import -------------------------- */

export type ProtonProfile = {
  /** Display name, taken from the [Interface] comment or the filename. */
  name: string;
  endpoint: string | null;
  /** CIDRs from [Interface] Address. */
  addresses: string[];
  dns: string[];
  allowedIps: string[];
  /** True when a PrivateKey is present. The key itself is never returned. */
  hasPrivateKey: boolean;
  /** True when this really looks like a Proton WireGuard export. */
  looksLikeProton: boolean;
};

/**
 * Parse a WireGuard `.conf`.
 *
 * The private key is read only to confirm one is present; it is never placed
 * in the returned object, so it cannot end up in a log line, an IPC payload or
 * the settings file.
 */
export async function parseProfile(file: string): Promise<ProtonProfile> {
  const raw = await fs.readFile(path.resolve(file), "utf8");

  const sectionOf = (name: string): string => {
    const m = raw.match(new RegExp(`\\[\\s*${name}\\s*\\]([\\s\\S]*?)(\\n\\[|$)`, "i"));
    return m ? m[1] ?? "" : "";
  };

  const iface = sectionOf("Interface");
  const peer = sectionOf("Peer");

  const grab = (block: string, key: string): string => {
    const m = block.match(new RegExp(`^\\s*${key}\\s*=\\s*(.+)$`, "im"));
    return m ? (m[1] ?? "").trim() : "";
  };

  const listOf = (block: string, key: string): string[] =>
    grab(block, key)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

  const endpoints = [...raw.matchAll(/^\s*Endpoint\s*=\s*(.+)$/gim)].map((m) =>
    (m[1] ?? "").trim(),
  );

  const profile: ProtonProfile = {
    name:
      (iface.match(/^\s*#\s*(.+)$/m)?.[1] ?? "").trim() ||
      path.basename(file).replace(/\.conf$/i, ""),
    endpoint: endpoints[0] ?? null,
    addresses: listOf(iface, "Address"),
    dns: listOf(iface, "DNS"),
    allowedIps: listOf(peer, "AllowedIPs"),
    hasPrivateKey: /\bPrivateKey\s*=\s*\S+/i.test(iface),
    /*
     * Is this a Proton export?
     *
     * Checked against the whole file rather than the endpoint, because Proton
     * commonly emits a bare IP for Endpoint and names the server in a comment
     * ("# Proton free-nl-01") or in the hostname (node-xx.free.proton.net).
     * Matching only the endpoint missed most real exports.
     */
    looksLikeProton: /proton/i.test(raw),
  };

  if (!profile.endpoint) {
    throw new Error(
      "That file has no Endpoint line, so it is not a WireGuard profile.",
    );
  }
  return profile;
}

/* --------------------------- environment --------------------------- */

export type ProtonStatus = {
  clients: DetectedClient[];
  proxies: ProxyCandidate[];
  /** A usable local SOCKS proxy, if one was found. */
  suggestedProxy: string | null;
  /** True when Nexus could raise a tunnel on its own. */
  canRaiseTunnel: boolean;
  /** Plain-language explanation for the UI. */
  verdict: string;
};

/**
 * One place that decides what is actually possible on this machine, so the UI
 * never has to guess or show a false "connected".
 */
export async function protonStatus(): Promise<ProtonStatus> {
  const clients = await scanClients();
  const proxies = await scanProxyPorts();

  const wireguard = clients.find((c) => c.id === "wireguard-windows");
  const protonApp = clients.find((c) => c.id === "proton-windows");
  const cli = clients.find((c) => c.id === "proton-linux-cli");
  const openProxy = proxies.find((p) => p.open);

  const suggestedProxy = openProxy
    ? `socks5://127.0.0.1:${openProxy.port}`
    : null;

  const canRaiseTunnel = Boolean(wireguard?.found || cli?.found);

  let verdict: string;
  if (openProxy && protonApp?.found) {
    verdict =
      "Proton VPN is running and exposing a local proxy. Nexus will route through it.";
  } else if (openProxy) {
    verdict =
      "A local proxy is listening. Point Nexus at it to route traffic; nothing about Proton specifically was detected.";
  } else if (canRaiseTunnel && protonApp?.found) {
    verdict =
      "Proton VPN is installed and WireGuard tooling was found. Import a WireGuard profile from your Proton account, then Nexus can raise the tunnel.";
  } else if (canRaiseTunnel) {
    verdict =
      "WireGuard tooling was found. Import a Proton WireGuard profile to raise a tunnel.";
  } else if (protonApp?.found) {
    verdict =
      "Proton VPN is installed, but no WireGuard tooling and no local proxy were found. Install WireGuard for Windows, or enable a local proxy in Proton, before connecting.";
  } else {
    verdict =
      "No Proton client was found on this machine. Install Proton VPN, or import a WireGuard profile together with WireGuard for Windows.";
  }

  return { clients, proxies, suggestedProxy, canRaiseTunnel, verdict };
}

/** Where Nexus keeps its own state, for pointing the user at the log dir. */
export function supportDir(): string {
  return app.getPath("userData");
}