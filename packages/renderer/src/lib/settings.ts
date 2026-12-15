import { useEffect, useState } from "react";
import { nexus } from "./api";

/**
 * Live settings snapshot.
 *
 * Several surfaces need to react to a settings change without owning the whole
 * settings form - the new-tab backdrop cares about the wallpaper and reduced
 * motion, the chrome cares about sidebar state. Polling each of them would be
 * both slow and wrong, so the snapshot is fetched once and then kept current
 * from the main process's `settings:onChanged` event.
 *
 * Returns null until the first read completes, so callers must handle "not
 * loaded yet" rather than rendering with a guessed default.
 */

type Settings = Awaited<ReturnType<typeof nexus.settings.get>>;

let cached: Settings | null = null;
let inflight: Promise<Settings> | null = null;
const listeners = new Set<(s: Settings) => void>();

/** One shared read, so N components mounting does not mean N IPC calls. */
function ensureLoaded(): Promise<Settings> {
  if (cached) return Promise.resolve(cached);
  inflight ??= nexus.settings
    .get()
    .then((s) => {
      cached = s;
      inflight = null;
      return s;
    })
    .catch((err) => {
      inflight = null;
      throw err;
    });
  return inflight;
}

/** Push a new snapshot to every subscriber. Exported for the preload bridge. */
export function publishSettings(s: Settings): void {
  cached = s;
  for (const fn of listeners) fn(s);
}

// Subscribe once, module-wide, for the lifetime of the renderer.
nexus.events.on("settings:onChanged", publishSettings);

export function useSettingsSnapshot(): Settings | null {
  const [s, setS] = useState<Settings | null>(cached);

  useEffect(() => {
    let alive = true;
    void ensureLoaded().then((next) => {
      if (alive) setS(next);
    });
    listeners.add(setS);
    return () => {
      alive = false;
      listeners.delete(setS);
    };
  }, []);

  return s;
}

/**
 * Apply a settings patch and keep every subscriber in step.
 *
 * The handler returns the full new settings, so the result is published rather
 * than re-fetched - one round trip instead of two.
 */
export async function patchSettings(
  patch: Partial<Settings>,
): Promise<Settings | null> {
  const next = await nexus.settings.update({ patch });
  publishSettings(next);
  return next;
}