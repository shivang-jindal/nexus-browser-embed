/**
 * Is this URL on the machine itself?
 *
 * Loopback is exempt from the HTTPS upgrade, the same way Chrome's HTTPS-First
 * Mode exempts it: a developer running a local server over plain http is not
 * making a security mistake, and rewriting their address would break their
 * work for no benefit.
 *
 * Pure and separate from `security.ts` so the rule can be tested without
 * Electron or a database.
 */

export function isLoopbackHostname(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".localhost")) return true;

  // IPv4 loopback is the whole 127.0.0.0/8, not just 127.0.0.1.
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) return Number(v4[1]) === 127;

  if (host === "::1") return true;
  // IPv4-mapped loopback, dotted (::ffff:127.0.0.1) or hex (::ffff:7f00:1):
  // WHATWG URL normalises the dotted form to hex.
  const mappedDotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(host);
  if (mappedDotted) return mappedDotted[1]!.startsWith("127.");
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (mappedHex) return Number.parseInt(mappedHex[1]!, 16) >> 8 === 127;

  return false;
}

/** Same rule, for a full URL. Unparseable URLs are not loopback. */
export function isLoopbackUrl(url: string): boolean {
  try {
    return isLoopbackHostname(new URL(url).hostname);
  } catch {
    return false;
  }
}
