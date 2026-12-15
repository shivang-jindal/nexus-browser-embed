/**
 * The content rules that apply to every site.
 *
 * These are separated from `security.ts` for one reason: they are pure
 * decisions, and `security.ts` pulls in Electron and the database the moment
 * it is imported. Keeping the decisions here means they can be tested without
 * launching a browser - and a rule that silently does nothing is exactly the
 * kind of thing a test has to catch.
 */

/** What to do with one request under the global content settings. */
export function globalContentRule(input: {
  blockScripts: boolean;
  resourceType: string;
}): "block" | "allow" {
  if (!input.blockScripts) return "allow";
  // The switch is labelled "scripts and frames", so that is exactly what it
  // blocks - no more (images, stylesheets and fonts still load) and no less.
  if (input.resourceType === "script" || input.resourceType === "subFrame") {
    return "block";
  }
  return "allow";
}

/**
 * Apply the spellcheck setting to a session.
 *
 * Returns whether the running Electron supports the call, so the caller can
 * degrade honestly on a version where it is missing rather than throwing.
 */
export function applySpellcheckSetting(
  sess: { setSpellCheckerEnabled?: (enabled: boolean) => void },
  enabled: boolean,
): boolean {
  if (typeof sess.setSpellCheckerEnabled !== "function") return false;
  sess.setSpellCheckerEnabled(enabled);
  return true;
}
