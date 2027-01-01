import { schemeOf } from "../browser/navigation";

/**
 * Policy for the Blood headless engine.
 *
 * Blood Browser (context-dot-dev/blood-browser) is a from-scratch, pre-alpha
 * browser engine: fast and tiny, but explicitly unaudited, with unaudited TLS
 * and worker processes that are usefulness isolation, not a security sandbox.
 * Nexus therefore uses it only for public, unauthenticated, headless work -
 * previews and thumbnails for pages nobody has opened yet - and never for
 * interactive tabs, sign-in, the vault, or any logged-in page. Everything in
 * this module exists to keep that boundary mechanical rather than promised:
 * the URL is checked here, the argument list is built here, and the child's
 * environment is scrubbed here. See docs/BLOOD-ENGINE.md.
 */

/** Output shapes Blood is allowed to produce for Nexus. */
export const BLOOD_FORMATS = ["markdown", "text", "links", "html", "metadata", "screenshot"] as const;
export type BloodFormat = (typeof BLOOD_FORMATS)[number];

/** Hard ceilings. A preview is a convenience, never a reason to hang the app. */
export const BLOOD_TIMEOUT_MS = 30_000;
export const BLOOD_MAX_TEXT_BYTES = 8 * 1024 * 1024;
export const BLOOD_MAX_SCREENSHOT_BYTES = 4 * 1024 * 1024;
export const BLOOD_MAX_CONCURRENCY = 2;
export const BLOOD_MAX_URL_LENGTH = 4096;

export type BloodUrlVerdict = { ok: true; url: string } | { ok: false; reason: string };

/**
 * IPv4 literal in a range that must never be handed to a headless engine:
 * loopback, RFC1918, link-local, and "this host". Blood resolves names
 * itself, so this covers literals; the engine additionally resolves the
 * host and refuses private answers (see blood-engine.ts).
 */
export function isPrivateIpv4Literal(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a === 0 || a === 127) return true; // this-host / loopback
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 169 && b === 254) return true; // link-local
  return false;
}

/** IPv6 (or IPv6-literal) host in a non-public range. */
export function isPrivateIpv6Literal(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "::1" || h === "::") return true;
  if (h.startsWith("fe80:") || h.startsWith("fe9") || h.startsWith("fea") || h.startsWith("feb")) return true;
  if (h.startsWith("fc") || h.startsWith("fd")) return true; // unique-local fc00::/7
  return false;
}

/** True when an IP address string (v4 or v6) is not a public address. */
export function isNonPublicAddress(address: string): boolean {
  return isPrivateIpv4Literal(address) || isPrivateIpv6Literal(address);
}

/**
 * Whether Nexus may hand this URL to Blood.
 *
 * http/https only - the same dangerous-scheme family the navigation guard
 * blocks, plus `nexus://` (internal pages are never rendered headlessly).
 * Credentials embedded in the URL are refused: a preview must never carry
 * a secret into an unaudited engine. Loopback and private hosts are refused
 * for the same reason a fetch service refuses them - this code path exists
 * for the public web, and a private address here would be a surprise, not
 * a feature.
 */
export function validateBloodUrl(raw: string): BloodUrlVerdict {
  const url = raw.trim();
  if (!url) return { ok: false, reason: "The address is empty." };
  if (url.length > BLOOD_MAX_URL_LENGTH) {
    return { ok: false, reason: "The address is too long for a headless preview." };
  }
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/.test(url)) {
    return { ok: false, reason: "The address contains whitespace or control characters." };
  }

  const scheme = schemeOf(url);
  if (scheme !== "http" && scheme !== "https") {
    return {
      ok: false,
      reason: `Nexus only renders http(s) pages headlessly; ${scheme || "a scheme-less"} addresses are refused.`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: "That address could not be read as a URL." };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: "Addresses with embedded credentials are never sent to the headless engine." };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host) return { ok: false, reason: "The address has no host." };
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    isPrivateIpv4Literal(host) ||
    isPrivateIpv6Literal(host)
  ) {
    return { ok: false, reason: "Headless previews are for public addresses, not local or private hosts." };
  }

  return { ok: true, url: parsed.href };
}

/**
 * The exact argument list for a Blood invocation.
 *
 * Blood is spawned without a shell, so an argument can never become a
 * command - but the list is still built from an allowlist here so no caller
 * can smuggle extra flags (there is deliberately no `--script`, `eval`,
 * `serve`, or `mcp` path: Nexus asks Blood to read a public page, nothing
 * more). Screenshots go to a caller-chosen temp file at thumbnail size.
 */
export function buildBloodArgs(
  format: BloodFormat,
  url: string,
  opts: { screenshotPath?: string } = {},
): string[] {
  switch (format) {
    case "markdown":
      return ["markdown", url];
    case "text":
      return ["text", url];
    case "links":
      return ["links", url];
    case "html":
      return ["html", url];
    case "metadata":
      return ["metadata", url];
    case "screenshot":
      if (!opts.screenshotPath) throw new Error("A screenshot needs an output path.");
      return [
        "screenshot",
        url,
        "--width", "560",
        "--height", "360",
        "--format", "jpeg",
        "--quality", "70",
        "-o", opts.screenshotPath,
      ];
  }
}

/**
 * Environment keys a Blood child may inherit.
 *
 * An allowlist, not a denylist: anything not named here - NODE_OPTIONS,
 * NEXUS_* configuration, tokens of every flavour - does not reach a
 * pre-alpha engine processing untrusted pages. The two BLOOD_* switches pin
 * Blood's own behaviour: no update notifier phoning home from a preview,
 * and no native JIT tier.
 */
const INHERITED_ENV_KEYS = [
  "PATH",
  "PATHEXT",
  "SystemRoot",
  "TEMP",
  "TMP",
  "USERPROFILE",
  "HOME",
  "LANG",
  "LC_ALL",
  "TZ",
  "COMSPEC",
  "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE",
] as const;

export function scrubbedBloodEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of INHERITED_ENV_KEYS) {
    const value = base[key];
    if (value !== undefined) env[key] = value;
  }
  env.BLOOD_BROWSER_NO_UPDATE_NOTIFIER = "1";
  env.BLOOD_JS_JIT = "0";
  return env;
}
