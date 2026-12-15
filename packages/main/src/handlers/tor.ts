// Tor IPC handlers.

import { registerIpc } from "../ipc-registry";
import { getSettings } from "../bootstrap";

export function registerTorHandlers(): void {
  registerIpc("tor:status", () => {
    const s = getSettings();
    return {
      enabled: s.torEnabled,
      proxy: s.torProxy,
    };
  });
}
