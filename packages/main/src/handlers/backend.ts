// Backend / update / sync IPC handlers.
//
// All calls are inert until the user opts in. No request leaves the machine
// from any of these handlers except the explicitly-enabled update check.

import { registerIpc } from "../ipc-registry";
import {
  getBackendStatus,
  setBackendDomain,
  setBackendEnabled,
  checkForUpdate,
  getSyncStatus,
} from "../services/backend";

export function registerBackendHandlers(): void {
  registerIpc("backend:status", () => getBackendStatus());

  registerIpc("backend:setDomain", (_e, input) => setBackendDomain(input.domain));

  registerIpc("backend:setEnabled", (_e, input) => {
    setBackendEnabled(input);
    return { ok: true };
  });

  registerIpc("backend:checkUpdate", () => checkForUpdate());

  registerIpc("backend:syncStatus", () => getSyncStatus());
}
