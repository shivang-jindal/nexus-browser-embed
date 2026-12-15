import fs from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/**
 * Local VPN tooling detection.
 *
 * Nexus cannot raise a tunnel itself, so everything useful happens through
 * software that can: a VPN client, a kernel-mode WireGuard, OpenVPN, or the
 * operating system's own VPN service. This finds what is installed and what
 * version, so the import plan can target something real rather than telling
 * the user to install something they already have.
 *
 * Every probe has a timeout. A missing binary on Windows can otherwise hang for
 * the tens of seconds it takes the loader to give up, and a VPN page that
 * freezes while it checks is worse than one that says "nothing found".
 */

const PROBE_TIMEOUT_MS = 2500;

export type VpnTool = {
  id: string;
  name: string;
  /** How Nexus will use it. */
  kind: "cli" | "gui" | "os";
  found: boolean;
  /** Executable path when we could resolve one. */
  path: string | null;
  /** Version string when the tool answered `--version` quickly. */
  version: string | null;
  /** Platforms this tool can actually be used on. */
  platforms: Array<"win32" | "darwin" | "linux">;
  hint: string;
};

type Probe = {
  id: string;
  name: string;
  kind: VpnTool["kind"];
  /** Candidate paths. A bare name is also tried on PATH. */
  paths: string[];
  platforms: VpnTool["platforms"];
  /** Argv that makes the tool print a version, or null to skip version checks. */
  versionArgs?: string[];
  hint: string;
};

const PROBES: Probe[] = [
  /* --------------------------- WireGuard --------------------------- */
  {
    id: "wireguard-windows",
    name: "WireGuard for Windows",
    kind: "gui",
    paths: [
      "C:/Program Files/WireGuard/wireguard.exe",
      "C:/Program Files (x86)/WireGuard/wireguard.exe",
    ],
    platforms: ["win32"],
    hint: "Imports .conf tunnels and can run them as a service.",
  },
  {
    id: "wireguard-cli",
    name: "wg (WireGuard CLI)",
    kind: "cli",
    paths: ["wg", "/usr/bin/wg", "/usr/local/bin/wg"],
    versionArgs: ["--version"],
    platforms: ["linux", "darwin"],
    hint: "Kernel-mode WireGuard. Used with `wg-quick up` on Linux.",
  },
  {
    id: "wireguard-go",
    name: "wireguard-go",
    kind: "cli",
    paths: ["wireguard-go", "/usr/bin/wireguard-go", "/usr/local/bin/wireguard-go"],
    versionArgs: ["--version"],
    platforms: ["linux", "darwin"],
    hint: "Userspace WireGuard implementation for hosts without the kernel module.",
  },

  /* ---------------------------- OpenVPN ---------------------------- */
  {
    id: "openvpn",
    name: "OpenVPN",
    kind: "cli",
    paths: [
      "openvpn",
      "C:/Program Files/OpenVPN/bin/openvpn.exe",
      "C:/Program Files/OpenVPN/bin/openvpn.exe",
      "/usr/sbin/openvpn",
      "/usr/bin/openvpn",
      "/usr/local/sbin/openvpn",
    ],
    versionArgs: ["--version"],
    platforms: ["win32", "darwin", "linux"],
    hint: "The reference .ovpn client. Reads every provider's OpenVPN profile.",
  },
  {
    id: "openvpn3",
    name: "OpenVPN 3",
    kind: "cli",
    paths: ["openvpn3", "/usr/local/sbin/openvpn3"],
    versionArgs: ["--version"],
    platforms: ["darwin", "linux"],
    hint: "macOS/Linux OpenVPN client with a cleaner interface.",
  },
  {
    id: "ovpntool",
    name: "ovpn-tool",
    kind: "cli",
    paths: ["ovpn-tool", "/usr/local/bin/ovpn-tool"],
    versionArgs: ["--version"],
    platforms: ["darwin"],
    hint: "Simple OpenVPN front-end; good for GUI users on macOS.",
  },

  /* --------------------- provider desktop clients --------------------- */
  {
    id: "protonvpn",
    name: "Proton VPN",
    kind: "gui",
    paths: [
      "C:/Program Files/ProtonVPN/ProtonVPN.exe",
      "C:/Program Files (x86)/ProtonVPN/ProtonVPN.exe",
      "/Applications/Proton VPN.app",
    ],
    platforms: ["win32", "darwin", "linux"],
    hint: "Can expose a local SOCKS proxy, which Nexus can route through.",
  },
  {
    id: "windscribe",
    name: "Windscribe",
    kind: "gui",
    paths: [
      "C:/Program Files/Windscribe/Windscribe.exe",
      "/Applications/Windscribe.app",
      "/usr/bin/windscribe-cli",
    ],
    platforms: ["win32", "darwin", "linux"],
    hint: "Provides a local SOCKS proxy on port 1080 while connected.",
  },
  {
    id: "mullvad",
    name: "Mullvad VPN",
    kind: "gui",
    paths: [
      "C:/Program Files/Mullvad VPN/Mullvad VPN.exe",
      "/Applications/Mullvad VPN.app",
    ],
    platforms: ["win32", "darwin"],
    hint: "First-class WireGuard support; also offers an OpenVPN client.",
  },
  {
    id: "openvpn-connect",
    name: "OpenVPN Connect",
    kind: "gui",
    paths: [
      "C:/Program Files/OpenVPN Connect/OpenVPNConnect.exe",
      "/Applications/OpenVPN Connect.app",
    ],
    platforms: ["win32", "darwin"],
    hint: "Profile-based OpenVPN client; imports .ovpn files directly.",
  },
  {
    id: "tunnelblick",
    name: "Tunnelblick",
    kind: "gui",
    paths: ["/Applications/Tunnelblick.app"],
    platforms: ["darwin"],
    hint: "The standard OpenVPN client on macOS; handles .ovpn and .tblk.",
  },

  /* ------------------------- system-level tools ------------------------- */
  {
    id: "openconnect",
    name: "openconnect",
    kind: "cli",
    paths: ["openconnect", "/usr/bin/openconnect"],
    versionArgs: ["--version"],
    platforms: ["linux", "darwin"],
    hint: "Handles IKEv2 and SSL VPN gateways directly from the command line.",
  },
  {
    id: "strongswan",
    name: "strongSwan",
    kind: "cli",
    paths: ["ipsec", "/usr/sbin/ipsec"],
    versionArgs: ["--version"],
    platforms: ["linux"],
    hint: "The IKEv2/IPsec daemon on Linux, driven through `ipsec`.",
  },
  {
    id: "tailscale",
    name: "Tailscale",
    kind: "cli",
    paths: ["tailscale", "C:/Program Files/Tailscale/tailscale.exe"],
    versionArgs: ["--version"],
    platforms: ["win32", "darwin", "linux"],
    hint: "Not a provider VPN, but routes through the same local proxy idea.",
  },
  {
    id: "warp",
    name: "Cloudflare WARP",
    kind: "gui",
    paths: [
      "C:/Program Files/Cloudflare/Cloudflare WARP.exe",
      "/Applications/Cloudflare WARP.app",
      "warp-cli",
    ],
    platforms: ["win32", "darwin", "linux"],
    hint: "Free, no account. `warp-cli registration connect` turns it on.",
  },
];

/** The OS's own VPN service, which handles IKEv2/L2TP with no third party. */
function osVpnSupport(): VpnTool {
  return {
    id: "os-vpn",
    name: "Operating system VPN",
    kind: "os",
    found: true,
    path: null,
    version: process.platform,
    platforms: ["win32", "darwin", "linux"],
    hint: "Built in. Handles IKEv2, L2TP and Cisco-compatible profiles.",
  };
}

async function exists(p: string): Promise<string | null> {
  try {
    await fs.access(p);
    return p;
  } catch {
    return null;
  }
}

async function versionOf(cmd: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await run(cmd, args, {
      timeout: PROBE_TIMEOUT_MS,
      windowsHide: true,
    });
    const first = stdout.split(/\r?\n/)[0]?.trim() ?? "";
    return first.slice(0, 60) || null;
  } catch {
    return null;
  }
}

export async function scanTools(): Promise<VpnTool[]> {
  const platform = process.platform as "win32" | "darwin" | "linux";
  const out: VpnTool[] = [osVpnSupport()];

  for (const probe of PROBES) {
    // Anything not usable on this platform is reported as not found rather
    // than omitted, so the user can see what would apply elsewhere.
    if (!probe.platforms.includes(platform)) {
      out.push({
        id: probe.id,
        name: probe.name,
        kind: probe.kind,
        found: false,
        path: null,
        version: null,
        platforms: probe.platforms,
        hint: probe.hint,
      });
      continue;
    }

    let hit: string | null = null;
    for (const candidate of probe.paths) {
      // A bare command name is resolved through PATH by execFile; an
      // absolute path is checked directly.
      if (candidate.includes("/") || /^[A-Za-z]:/.test(candidate)) {
        hit = await exists(candidate);
      } else {
        const found = await onPath(candidate);
        hit = found ? candidate : null;
      }
      if (hit) break;
    }

    let version: string | null = null;
    if (hit && probe.versionArgs) version = await versionOf(hit, probe.versionArgs);

    out.push({
      id: probe.id,
      name: probe.name,
      kind: probe.kind,
      found: Boolean(hit),
      path: hit,
      version,
      platforms: probe.platforms,
      hint: probe.hint,
    });
  }

  return out;
}

async function onPath(bin: string): Promise<boolean> {
  const path = process.env.PATH ?? "";
  const exts =
    process.platform === "win32"
      ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";")
      : [""];
  for (const dir of path.split(process.platform === "win32" ? ";" : ":")) {
    if (!dir) continue;
    for (const ext of exts) {
      if (await exists(`${dir}/${bin}${ext}`)) return true;
    }
  }
  return false;
}