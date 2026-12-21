/**
 * Navigation guards. Anything that could hand control to an external handler
 * or escape the browser's own trust model is blocked at the WebContents level,
 * not merely at the UI layer.
 */

/**
 * Scheme names WITHOUT the colon, to match `schemeOf`.
 *
 * They used to carry their colons while `schemeOf` stripped them, so no entry
 * ever matched and this guard allowed everything it was written to stop.
 */
const DANGEROUS_SCHEMES = [
  "javascript",
  "vbscript",
  "file",
  "data",
  "blob",
  "about",
  "chrome",
  "devtools",
  "chrome-extension",
  "view-source",
  "ws",
  "wss",
];

export function schemeOf(url: string): string {
  const i = url.indexOf(":");
  if (i === -1) return "";
  return url.slice(0, i).toLowerCase();
}

export function isDangerousUrl(url: string): boolean {
  const s = schemeOf(url);
  return DANGEROUS_SCHEMES.includes(s);
}

/**
 * Blocks navigations away from the renderer shell (the chrome view) and
 * dangerous schemes. Internal `nexus://` pages are always allowed.
 */
export function shouldBlockNavigation(url: string): boolean {
  if (!url) return true;
  if (url.startsWith("nexus://")) return false;
  if (isDangerousUrl(url)) return true;
  return false;
}

/**
 * The user-facing reason a navigation was refused, or null when it was fine.
 *
 * A blocked navigation otherwise looks like a dead link: the page does
 * nothing and nothing says why. The reason is built here, next to the rule,
 * so the notice can never describe a different decision than the one made.
 * The URL itself is deliberately not included - it came from the page.
 */
export function blockedNavigationReason(url: string): string | null {
  if (!shouldBlockNavigation(url)) return null;
  const scheme = schemeOf(url);
  if (!scheme) return "Nexus blocked an address it could not read.";
  return `Nexus blocked a ${scheme}: link because that scheme is not safe to open here.`;
}