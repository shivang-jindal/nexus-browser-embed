// Optional update + sync backend.
//
// Nexus is local-first and silent by default. This module defines a *single*
// configurable base domain from which update and sync endpoints are derived.
// It makes NO network request unless the user explicitly opts in through
// settings (backendEnabled + backendUpdateEnabled). Nothing is telemetry, and
// no device identifier is ever attached to a request.
//
// The default domain is a sane placeholder that can be pointed at a
// self-hosted server. See docs/BACKEND.md for how to deploy one.

import { getSettings, saveSettings } from "../bootstrap";
import { emit } from "../ipc-registry";
import { DEFAULT_SETTINGS } from "@nexus/shared/types/browser";

/** A single hostname. No scheme, path, port, userinfo or whitespace allowed. */
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export function validateDomain(input: string): { ok: boolean; reason?: string; domain: string } {
  const domain = input.trim().toLowerCase();
  if (!domain) return { ok: false, reason: "Domain is empty", domain };
  if (domain.length > 253) return { ok: false, reason: "Domain is too long", domain };
  if (/[\s/:@?#\\]/.test(domain)) {
    return { ok: false, reason: "Use a hostname only (no scheme, port or path)", domain };
  }
  if (domain.includes("..")) {
    return { ok: false, reason: "Domain has an empty label", domain };
  }
  const labels = domain.split(".");
  // Allow `localhost` for self-hosted development, otherwise require a dot.
  if (labels.length < 2 && domain !== "localhost") {
    return { ok: false, reason: "Domain must include a top-level domain", domain };
  }
  for (const label of labels) {
    if (!LABEL.test(label)) {
      return { ok: false, reason: `Invalid label: ${label}`, domain };
    }
  }
  return { ok: true, domain };
}

/** https-only endpoints derived from one domain. */
export function backendEndpoints(domain: string): { update: string; sync: string } {
  return {
    update: `https://${domain}/updates/`,
    sync: `https://${domain}/v1/sync`,
  };
}

export type BackendStatus = {
  domain: string;
  enabled: boolean;
  updateEnabled: boolean;
  syncEnabled: boolean;
  endpoints: { update: string; sync: string };
  valid: boolean;
};

export function getBackendStatus(): BackendStatus {
  const s = getSettings();
  const domain = s.backendDomain || DEFAULT_SETTINGS.backendDomain;
  return {
    domain,
    enabled: s.backendEnabled,
    updateEnabled: s.backendUpdateEnabled,
    syncEnabled: s.backendSyncEnabled,
    endpoints: backendEndpoints(domain),
    valid: validateDomain(domain).ok,
  };
}

/** Set the backend domain. Validation happens before anything is persisted. */
export function setBackendDomain(input: string): { ok: boolean; reason?: string; domain: string } {
  const result = validateDomain(input);
  if (!result.ok) return result;
  const s = getSettings();
  const next = { ...s, backendDomain: result.domain };
  saveSettings(next);
  emit("settings:onChanged", next);
  return { ok: true, domain: result.domain };
}

/** Flip the opt-in flags. Never enables anything implicitly. */
export function setBackendEnabled(patch: {
  enabled?: boolean;
  updateEnabled?: boolean;
  syncEnabled?: boolean;
}): void {
  const s = getSettings();
  const next = {
    ...s,
    ...(patch.enabled !== undefined ? { backendEnabled: patch.enabled } : {}),
    ...(patch.updateEnabled !== undefined ? { backendUpdateEnabled: patch.updateEnabled } : {}),
    ...(patch.syncEnabled !== undefined ? { backendSyncEnabled: patch.syncEnabled } : {}),
  };
  saveSettings(next);
  emit("settings:onChanged", next);
}

export type UpdateCheck = {
  available: boolean | null;
  version?: string;
  url?: string;
  reason?: string;
};

/**
 * Check the update feed. Makes a request ONLY when both the master switch and
 * the update switch are on and the domain is valid. A short timeout keeps a
 * dead server from hanging the UI.
 */
export async function checkForUpdate(): Promise<UpdateCheck> {
  const status = getBackendStatus();
  if (!status.enabled || !status.updateEnabled) {
    return { available: null, reason: "Update checks are off" };
  }
  if (!status.valid) {
    return { available: null, reason: "Backend domain is invalid" };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${status.endpoints.update}latest.yml`, {
      signal: controller.signal,
      headers: { "User-Agent": "Nexus-Updater/1.0", Accept: "text/yaml, text/plain, */*" },
      redirect: "error", // never follow a redirect off the configured domain
    });
    if (!res.ok) {
      return { available: null, reason: `Update server returned ${res.status}` };
    }
    const text = await res.text();
    // electron-builder's generic feed starts with `version: x.y.z`.
    const match = text.match(/^version:\s*([^\s#]+)/m);
    const version = match?.[1]?.trim();
    if (!version) {
      return { available: null, reason: "Update feed had no version" };
    }
    return {
      available: version !== process.env.NX_APP_VERSION,
      version,
      url: status.endpoints.update,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { available: null, reason: `Update check failed: ${reason}` };
  } finally {
    clearTimeout(timeout);
  }
}

/** In-memory sync status. No sync transport exists yet - this reports state. */
let lastSyncAt: number | null = null;
let lastSyncStatus: "idle" | "synced" | "error" = "idle";

export function getSyncStatus(): { enabled: boolean; lastSyncAt: number | null; status: "idle" | "synced" | "error" } {
  return { enabled: getBackendStatus().syncEnabled, lastSyncAt, status: lastSyncStatus };
}

export function recordSync(status: "synced" | "error"): void {
  lastSyncStatus = status;
  if (status === "synced") lastSyncAt = Date.now();
}
