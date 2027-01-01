import { registerIpc } from "../ipc-registry";
import { getSettings } from "../bootstrap";
import { BloodError, bloodEngine } from "../services/blood-engine";

/**
 * Blood headless-engine handlers.
 *
 * The opt-in lives in settings and is checked here, at the IPC boundary,
 * before the engine is touched at all: with `bloodEngineEnabled` off, no
 * Blood process can be started from any renderer, trusted or not. Engine
 * failures are re-thrown as plain Errors with user-facing messages - the
 * renderer shows them in the preview panel rather than a dead tab.
 */
export function registerBloodHandlers(): void {
  registerIpc("blood:status", async () => {
    const bin = bloodEngine.binary();
    return {
      enabled: getSettings().bloodEngineEnabled,
      available: bin !== null,
      version: bin ? await bloodEngine.version() : null,
      source: bin?.source ?? null,
    };
  });

  registerIpc("blood:extract", async (_event, input) => {
    if (!getSettings().bloodEngineEnabled) {
      throw new Error(
        "The Blood headless engine is off. Enable it in Settings > Performance and memory.",
      );
    }
    try {
      return await bloodEngine.extract(input.url, input.format);
    } catch (err) {
      if (err instanceof BloodError) throw new Error(err.message);
      throw err;
    }
  });
}
