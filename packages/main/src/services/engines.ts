import { stmt, tx, toTs } from "../db";
import { ENGINES, type Engine } from "./search";
import { randomId } from "@nexus/shared/utils/id";

/**
 * User-defined search engines.
 *
 * Built-ins stay in code - they ship with the browser and cannot be edited or
 * removed, which means a user can never end up with no way to search at all.
 * Custom engines are rows and are identified by a `user_` id prefix, so the two
 * sets can never collide on an id.
 */

/** Marks an engine as user-defined. Checked before any delete or edit. */
export const CUSTOM_PREFIX = "user_";

export type CustomEngine = {
  id: string;
  name: string;
  urlTemplate: string;
  createdAt: Date;
};

type Row = {
  id: string;
  name: string;
  url_template: string;
  created_at: number;
};

const toCustom = (r: Row): CustomEngine => ({
  id: r.id,
  name: r.name,
  urlTemplate: r.url_template,
  createdAt: new Date(r.created_at),
});

export function listCustomEngines(): CustomEngine[] {
  return stmt<Row, []>("SELECT * FROM search_engines ORDER BY created_at ASC").all().map(
    toCustom,
  );
}

/** Built-ins followed by the user's own, which is the order shown in the picker. */
export function listEngines(): Array<Engine | CustomEngine> {
  return [...ENGINES, ...listCustomEngines()];
}

/**
 * Validate a URL template.
 *
 * A template is turned into a live URL the moment the user searches, so it has
 * to be an http(s) URL containing exactly one `%s` placeholder. Anything else -
 * `javascript:`, `file:`, a template with no placeholder - is refused here
 * rather than discovered when it fires.
 */
export function validateTemplate(template: string): string | null {
  const t = template.trim();
  if (!t) return "The URL template is empty.";

  const placeholders = t.split("%s").length - 1;
  if (placeholders !== 1) {
    return "The URL must contain %s exactly once, where the search term goes.";
  }

  let url: URL;
  try {
    url = new URL(t.replace("%s", "probe"));
  } catch {
    return "That is not a valid URL.";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return "Only http and https search URLs are allowed.";
  }
  return null;
}

export function addCustomEngine(input: {
  name: string;
  urlTemplate: string;
}): CustomEngine {
  const name = input.name.trim();
  const template = input.urlTemplate.trim();

  if (!name) throw new Error("Give the search engine a name.");
  const problem = validateTemplate(template);
  if (problem) throw new Error(problem);

  const clash = stmt<{ id: string }, [string]>(
    "SELECT id FROM search_engines WHERE lower(name) = lower(?)",
  ).get(name);
  if (clash) throw new Error(`You already have a search engine called "${name}".`);

  const engine: CustomEngine = {
    id: `${CUSTOM_PREFIX}${randomId("eng")}`,
    name,
    urlTemplate: template,
    createdAt: new Date(),
  };

  tx(() => {
    stmt<unknown, [string, string, string, number]>(
      `INSERT INTO search_engines (id, name, url_template, created_at)
       VALUES (?, ?, ?, ?)`,
    ).run(engine.id, engine.name, engine.urlTemplate, toTs(engine.createdAt));
  });

  return engine;
}

export function removeCustomEngine(id: string): void {
  // Never let a delete reach a built-in, even if an id is forged.
  if (!id.startsWith(CUSTOM_PREFIX)) {
    throw new Error("Built-in search engines cannot be removed.");
  }
  stmt<unknown, [string]>("DELETE FROM search_engines WHERE id = ?").run(id);
}

/**
 * Resolve an engine id to a template, custom engines included.
 *
 * A settings file that references a deleted custom engine falls back to the
 * first built-in rather than failing every search.
 */
export function templateFor(engineId: string): string {
  const custom = stmt<Row, [string]>(
    "SELECT * FROM search_engines WHERE id = ?",
  ).get(engineId);
  if (custom) return custom.url_template;
  return (ENGINES.find((e) => e.id === engineId) ?? ENGINES[0]!).urlTemplate;
}