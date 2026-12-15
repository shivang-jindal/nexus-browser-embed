import type { NexusApi } from "@nexus/shared/types/nexus-api";

/**
 * The preload script exposes the bridge as `window.nexus` via contextBridge.
 * Declaring it here means every renderer module gets full typing without
 * having to import the API type individually.
 */
declare global {
  interface Window {
    nexus: NexusApi;
  }
}

export {};