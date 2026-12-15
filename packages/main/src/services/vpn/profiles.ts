import path from "node:path";
import type { Protocol } from "./catalog";

/**
 * Connection profile parsing.
 *
 * Handles the formats providers actually hand out. The goal is never to hold
 * secrets - every parser reports *that* a credential is present, never its
 * value - so nothing sensitive can reach a log line, an IPC payload or the
 * settings file.
 *
 * A parsed profile is used for one thing: telling the user, and the local VPN
 * client, exactly what to connect to.
 */

export type ParsedProfile = {
  /** Which format this was recognised as. */
  protocol: Protocol;
  /** The file it came from. Carried on the profile so plans can name it. */
  file: string;
  /** Display name, from the file or the first comment. */
  name: string;
  /** Remote endpoint, host:port, when the format has one. */
  remote: string | null;
  /** Everything the format exposed, minus secrets. */
  summary: string[];
  /** True when a usable credential is embedded. */
  hasCredential: boolean;
  /**
   * Which provider this looks like, from the endpoint host.
   *
   * Only Proton is recognised, because it is the one that was previously
   * supported and it is the one whose free tier most people are hunting for.
   * "unknown" is a normal answer and carries no blame - most providers
   * deliberately obscure their hostnames.
   */
  source: "proton" | "unknown";
  /** Warnings that should be shown before the user proceeds. */
  warnings: string[];
};

/**
 * Proton's endpoint domains, free tier and paid alike.
 *
 * Free servers live under `free.proton.net`; paid nodes use the protonvpn
 * domains. Matching on suffix rather than the whole host means a new regional
 * subdomain still resolves without a code change.
 */
const PROTON_HOSTS = [
  ".free.proton.net",
  ".protonvpn.net",
  ".protonvpn.com",
  ".proton.me",
  ".protonmail.net",
];

function detectSource(remote: string | null): "proton" | "unknown" {
  if (!remote) return "unknown";
  const host = remote.replace(/^\[|\]$/g, "").split(":")[0]?.toLowerCase() ?? "";
  return PROTON_HOSTS.some((h) => host === h.slice(1) || host.endsWith(h)) ? "proton" : "unknown";
}

/* ------------------------------ WireGuard ------------------------------ */

export function parseWireGuard(raw: string, file: string): ParsedProfile {
  const warnings: string[] = [];
  const section = (name: string): string => {
    const m = raw.match(new RegExp(`\\[\\s*${name}\\s*\\]([\\s\\S]*?)(\\n\\[|$)`, "i"));
    return m ? (m[1] ?? "") : "";
  };
  const grab = (block: string, key: string): string => {
    const m = block.match(new RegExp(`^\\s*${key}\\s*=\\s*(.+)$`, "im"));
    return m ? (m[1] ?? "").trim() : "";
  };
  const list = (block: string, key: string): string[] =>
    grab(block, key)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

  const iface = section("Interface");
  const peer = section("Peer");
  const endpoints = [...raw.matchAll(/^\s*Endpoint\s*=\s*(.+)$/gim)].map((m) =>
    (m[1] ?? "").trim(),
  );

  const allowed = list(peer, "AllowedIPs");
  const hasCredential = /\bPrivateKey\s*=\s*\S+/i.test(iface);
  const summary = [
    `Address: ${list(iface, "Address").join(", ") || "—"}`,
    `DNS: ${list(iface, "DNS").join(", ") || "—"}`,
    `AllowedIPs: ${allowed.join(", ") || "—"}`,
    `Endpoint: ${endpoints[0] ?? "—"}`,
  ];

  if (!hasCredential) {
    warnings.push(
      "No PrivateKey in this file. WireGuard needs the private key; a config without one cannot connect.",
    );
  }
  // 0.0.0.0/0 is what makes the kill switch able to drop everything when the
  // tunnel dies. Its absence is worth flagging before connecting.
  if (allowed.length > 0 && !allowed.includes("0.0.0.0/0")) {
    warnings.push(
      "AllowedIPs does not include 0.0.0.0/0, so traffic outside this list will bypass the tunnel.",
    );
  }
  if (/\bPersistentKeepalive\s*=/i.test(peer)) {
    summary.push("Keepalive: enabled");
  }

  return {
    protocol: "wireguard",
    file,
    name:
      (iface.match(/^\s*#\s*(.+)$/m)?.[1] ?? "").trim() ||
      path.basename(file).replace(/\.(conf|ini|txt)$/i, ""),
    remote: endpoints[0] ?? null,
    summary,
    hasCredential,
    source: detectSource(endpoints[0] ?? null),
    warnings,
  };
}

/* ------------------------------- OpenVPN ------------------------------- */

export function parseOpenVpn(raw: string, file: string): ParsedProfile {
  const warnings: string[] = [];
  const lines = raw.split(/\r?\n/);

  // Directives are `name value`; the rest are comments or blank.
  const directives = new Map<string, string>();
  for (const line of lines) {
    const t = line.trim();
    if (!t || t.startsWith("#") || t.startsWith(";") || t.startsWith("<")) continue;
    const sp = t.indexOf(" ");
    if (sp === -1) directives.set(t.toLowerCase(), "");
    else directives.set(t.slice(0, sp).toLowerCase(), t.slice(sp + 1).trim());
  }

  const remote = directives.get("remote") ?? null;
  const proto =
    directives.get("proto")?.toLowerCase() ??
    (remote?.includes(":1194") ? "udp" : "udp");

  // Secrets can be inline in the file, or supplied separately by the provider.
  const inlineUser = directives.has("auth-user-pass") && !!directives.get("auth-user-pass");
  const inlineCert = /<(ca|cert|key|tls-auth)>[\s\S]*?<\/\1>/i.test(raw);
  const hasCredential = inlineUser || inlineCert;

  const summary = [
    `Remote: ${remote ?? "—"}`,
    `Protocol: ${proto.toUpperCase()}`,
    `Cipher: ${directives.get("cipher") ?? "server default"}`,
    `Auth: ${directives.get("auth") ?? "—"}`,
  ];

  if (directives.get("auth-user-pass") === "") {
    summary.push("Auth: username and password are prompted for");
    warnings.push(
      "This config prompts for a username and password. Providers usually list those separately on their manual-setup page.",
    );
  }
  if (directives.has("tls-auth") || directives.has("tls-crypt")) {
    summary.push("Control channel: TLS-auth");
  }

  const name =
    (raw.match(/^#\s*(.+)$/m)?.[1] ?? "").trim() ||
    path.basename(file).replace(/\.ovpn$/i, "");

  // Many consumer configs embed the certificate inline, which is normal.
  if (inlineCert) {
    summary.push("Certificates: embedded");
  }

  return {
    protocol: "openvpn",
    file,
    name,
    remote,
    summary,
    hasCredential,
    source: detectSource(remote),
    warnings,
  };
}

/* ---------------------------- IKEv2 / IPSec ---------------------------- */

/**
 * IKEv2 profiles arrive as `.mobileconfig` (XML property list), not something
 * we can meaningfully execute. They are recognised and described so the user
 * gets told what to do with the file rather than a parse failure.
 */
export function looksLikeIkev2(raw: string): boolean {
  return /<key>IPSec.*(RemoteAddress|LocalIdentifier)/i.test(raw) ||
    /PayloadType.*(IKEv2|IPSec)/i.test(raw) ||
    /com\.apple\.security\.ikev2/i.test(raw);
}

/* ------------------------------- detect ------------------------------- */

export type ParseResult = ParsedProfile;

/** Sniff the format and parse it. Throws with a message meant for the user. */
export function parseProfile(raw: string, file: string): ParseResult {
  if (!raw.trim()) throw new Error("That file is empty.");

  const ext = path.extname(file).toLowerCase();

  // WireGuard and OpenVPN are structurally unambiguous.
  if (/^\s*\[\s*Interface\s*\]/m.test(raw) && /^\s*PrivateKey\s*=/m.test(raw)) {
    return parseWireGuard(raw, file);
  }

  // Structurally WireGuard but with no private key. This is worth refusing
  // rather than accepting with a warning: the extension fallback below would
  // otherwise hand back a plausible-looking profile for a file that provably
  // cannot connect, and the user would find out at the moment they expected to
  // be protected.
  if (/^\s*\[\s*(Interface|Peer)\s*\]/m.test(raw)) {
    throw new Error(
      "That is a WireGuard profile with no PrivateKey. WireGuard needs the " +
        "private key, so this file cannot connect. Check you exported the " +
        "complete config rather than just the public half.",
    );
  }

  if (/^\s*(remote|client|dev)\s/m.test(raw) && !/^\s*\[/m.test(raw)) {
    return parseOpenVpn(raw, file);
  }
  if (looksLikeIkev2(raw)) {
    return {
      protocol: "ikev2",
      name: path.basename(file),
      remote: null,
      summary: [
        "Apple configuration profile (IKEv2 / IPsec)",
        "Install it on the device, or read the gateway and credentials from it",
      ],
      hasCredential: /<key>(Password|SharedSecret)<\/key>/i.test(raw),
      source: "unknown" as const,
      warnings: [
        "IKEv2 profiles are handled by the operating system, not by Nexus. " +
          "On Windows, import the .mobileconfig and add it under Settings → Network → VPN.",
      ],
      file,
    };
  }

  // Fall back on the extension so a file with an unfamiliar body still gets a
  // useful attempt rather than a bare "unrecognised".
  if (ext === ".ovpn") return parseOpenVpn(raw, file);
  if (ext === ".conf") return parseWireGuard(raw, file);

  throw new Error(
    "That file is not a WireGuard (.conf) or OpenVPN (.ovpn) profile. " +
      "If it is a manual VPN configuration, most providers offer those two formats.",
  );
}
