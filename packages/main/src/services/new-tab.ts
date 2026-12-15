import { getSettings } from "../bootstrap";
import { newTabUrlOrDefault } from "@nexus/shared/utils/url";

/**
 * The page a new tab opens on.
 *
 * `newTabUrl` was a stored setting with no reader: every new tab opened
 * `nexus://newtab` because that string was written into the renderer. The value
 * is validated on the way in (the settings page refuses anything that is not an
 * http(s) URL or a known internal page) and again on the way out, so a bad
 * value written directly to the database cannot turn the new-tab button into a
 * navigation to an arbitrary scheme.
 */
export function newTabTarget(): string {
  return newTabUrlOrDefault(getSettings().newTabUrl);
}
