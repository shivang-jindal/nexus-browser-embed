import { api, expose, inertBridge } from "./api";

/*
 * Tab preload.
 *
 * This is attached to EVERY tab, including third-party websites. Electron
 * re-runs the preload on each navigation, so the document's protocol can be
 * inspected here and the bridge granted per-origin:
 *
 *   nexus://  -> full NexusApi (our own trusted internal pages)
 *   anything -> inert surface with zero IPC
 *
 * Without this gate, any website loaded in a tab could call tabs:*, shell:*,
 * passwords:* and the rest of the IPC surface.
 */
let protocol = "unknown:";
try {
  protocol = window.location.protocol;
} catch {
  /* fall through to the inert surface */
}

expose(protocol === "nexus:" ? api : inertBridge());