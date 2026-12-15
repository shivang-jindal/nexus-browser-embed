// Fingerprinting IPC handlers.

import { registerIpc } from "../ipc-registry";
import { getSettings } from "../bootstrap";

export function registerFingerprintingHandlers(): void {
  registerIpc("fingerprinting:status", () => {
    const s = getSettings();
    return {
      enabled: s.fingerprintingProtection,
      reduceUserAgent: s.reduceUserAgent,
    };
  });
}
