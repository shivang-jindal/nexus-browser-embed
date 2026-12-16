import { getSettings } from "../bootstrap";
import { homepageUrlOrDefault } from "@nexus/shared/utils/url";

/**
 * The page opened at startup when there is nothing to restore.
 *
 * `homepage` used to be a stored string nobody read: startup always opened the
 * new-tab page. It is now the fallback for a fresh launch and for a new window
 * after the last one was closed - the two moments a browser shows "its" page.
 *
 * Validated on the way out exactly like the new-tab target, because the value
 * lives in a database row that anything on the machine could edit: only
 * http(s) and known nexus:// pages are allowed through.
 */
export function homepageTarget(): string {
  return homepageUrlOrDefault(getSettings().homepage);
}
