import type { Session } from "electron";
import { onInsecureConnection } from "./privacy-leak";
import { installTorProxy } from "./tor";
import { seedFirewallRules } from "./firewall";

/**
 * The one and only request filter.
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * Three services each wanted a `webRequest.onBeforeRequest` listener on the
 * profile session:
 *
 *   - the ad blocker (services/adblock.ts)
 *   - the security policy (services/security.ts)
 *   - the VPN tunnel (services/tunnel.ts)
 *
 * Electron keeps only the LAST listener attached to a session for a given
 * filter. All three used the same filter, so only the last one registered was
 * ever called, and the other two were silently doing nothing. The security
 * page reported a policy that was not being enforced, and the ad blocker
 * could be switched on with no effect at all.
 *
 * So there is now ONE listener, and the other services contribute DECISIONS
 * to it. A decision is one of:
 *
 *   { action: "allow" }              - let the request through
 *   { action: "cancel", reason }     - refuse it
 *   { action: "redirect", url }      - send it somewhere else
 *
 * THE ORDER
 * ---------
 * 1. The tunnel. Routing comes first: if traffic has to leave through a
 *    proxy, it is redirected before anything else is even considered. The
 *    kill switch also lives here, because a request that must not leave the
 *    machine must not be sent to an ad blocker first.
 *
 * 2. Transport. The HTTPS upgrade rewrites the request, so it comes before
 *    the content rules - the rewritten request is what the content rules
 *    then judge.
 *
 * 3. The ad blocker.
 *
 * 4. The per-site rules: blocked sites, insecure sub-resources, and sites
 *    whose scripts the user turned off.
 */

export type RequestDecision =
  | { action: "allow" }
  | { action: "cancel"; reason: string }
  | { action: "redirect"; url: string };

/**
 * The request log.
 *
 * Chromium's `net-internals` page cannot exist here - it reads the browser
 * process's own network stack through an internal channel. But the useful
 * part of it can: this is a rolling record of every request the browser
 * made, with the status and how long it took.
 *
 * It lives here because this module is the only place that sees every
 * request.
 */
export type LoggedRequest = {
  id: number;
  url: string;
  method: string;
  status: number | null;
  resourceType: string;
  durationMs: number | null;
  error: string | null;
  blocked: boolean;
  at: number;
};

/** How many requests are kept. */
const LOG_LIMIT = 400;

const requestLog: LoggedRequest[] = [];
let nextRequestId = 1;
/** When each in-flight request started, keyed by its Chromium request id. */
const startedAt = new Map<number, number>();

/** Record a request that has finished, successfully or not. */
export function recordRequest(
  entry: Omit<LoggedRequest, "id" | "at"> & { at?: number },
): void {
  const url = entry.url;
  if (url.startsWith("http://")) {
    const sensitivePath = /(login|signin|sign-in|auth|account|password|checkout|payment)/i;
    if (sensitivePath.test(url)) {
      try {
        new URL(url);
        onInsecureConnection(url);
      } catch {
        /* ignore */
      }
    }
  }
  requestLog.unshift({
    ...entry,
    id: nextRequestId++,
    at: entry.at ?? Date.now(),
  });
  if (requestLog.length > LOG_LIMIT) requestLog.length = LOG_LIMIT;
}

/** The recorded requests, newest first. */
export function getRequestLog(): LoggedRequest[] {
  return requestLog.map((r) => ({ ...r }));
}

/** Forget every recorded request. */
export function clearRequestLog(): void {
  requestLog.length = 0;
  startedAt.clear();
}

/** Record a request that was refused before it left the machine. */
function logBlocked(details: {
  id: number;
  url: string;
  method: string;
  resourceType: string;
}): void {
  const start = startedAt.get(details.id);
  startedAt.delete(details.id);
  recordRequest({
    url: details.url,
    method: details.method,
    status: null,
    resourceType: details.resourceType,
    durationMs: start === undefined ? null : Date.now() - start,
    error: "blocked",
    blocked: true,
  });
}

const installed = new WeakSet<Session>();

/*
 * The policies, resolved once.

 * They are loaded lazily because the services import each other in places,
 * and a static import would make the cycle resolve differently depending on
 * which module loaded first. The result is cached, so the cost is paid once
 * rather than on every request.
 */
type Policies = {
  tunnelDecision: (url: string) => RequestDecision;
  torDecision: (url: string) => { action: "allow" | "cancel" | "redirect"; reason?: string };
  transportDecision: (url: string) => RequestDecision;
  siteDecision: (details: { url: string; resourceType: string }) => RequestDecision;
  isBlocked: (url: string) => boolean;
  checkFirewall: (url: string) => "block" | "allow";
  applyHeaderPolicy: (
    headers: Record<string, string[]>,
  ) => Record<string, string[]>;
  stripFingerprintHeaders: (
    headers: Record<string, string[]>,
  ) => Record<string, string[]>;
};

let policies: Policies | null = null;

function policies_(): Policies {
  if (policies) return policies;
  policies = {
    tunnelDecision: (require("./tunnel") as typeof import("./tunnel")).tunnelDecision,
    torDecision: (require("./tor") as typeof import("./tor")).torDecision,
    transportDecision: (require("./security") as typeof import("./security"))
      .transportDecision,
    siteDecision: (require("./security") as typeof import("./security")).siteDecision,
    isBlocked: (require("./adblock") as typeof import("./adblock")).isBlocked,
    checkFirewall: (require("./firewall") as typeof import("./firewall")).checkFirewall,
    applyHeaderPolicy: (require("./security") as typeof import("./security"))
      .applyHeaderPolicy,
    stripFingerprintHeaders: (require("./adblock") as typeof import("./adblock"))
      .stripFingerprintHeaders,
  };
  return policies;
}

/** Install the composed request policy on a session. Idempotent. */
export function installRequestPolicy(sess: Session): void {
  if (installed.has(sess)) return;
  installed.add(sess);

  seedFirewallRules();
  installTorProxy(sess);

  const filter = { urls: ["*://*/*"] };

  sess.webRequest.onBeforeRequest(filter, (details, callback) => {
    const p = policies_();

    // Note when it started, so the log can say how long it took.
    startedAt.set(details.id, Date.now());

    // 0. Firewall. Block known-bad destinations before anything else.
    const fw = p.checkFirewall(details.url);
    if (fw === "block") {
      logBlocked(details);
      callback({ cancel: true });
      return;
    }

    // 1. Tor routing decision.
    const tor = p.torDecision(details.url);
    if (tor.action === "cancel") {
      logBlocked(details);
      callback({ cancel: true });
      return;
    }

    // 1b. Routing (tunnel/VPN).
    const tunnel = p.tunnelDecision(details.url);
    if (tunnel.action === "cancel") {
      logBlocked(details);
      callback({ cancel: true });
      return;
    }
    if (tunnel.action === "redirect") {
      callback({ cancel: false, redirectURL: tunnel.url });
      return;
    }

    // 2. Transport.
    const transport = p.transportDecision(details.url);
    if (transport.action === "redirect") {
      callback({ cancel: false, redirectURL: transport.url });
      return;
    }
    if (transport.action === "cancel") {
      logBlocked(details);
      callback({ cancel: true });
      return;
    }

    // 3. The ad blocker.
    if (p.isBlocked(details.url)) {
      logBlocked(details);
      callback({ cancel: true });
      return;
    }

    // 4. The per-site rules.
    const site = p.siteDecision({
      url: details.url,
      resourceType: details.resourceType,
    });
    if (site.action === "cancel") {
      logBlocked(details);
      callback({ cancel: true });
      return;
    }
    if (site.action === "redirect") {
      callback({ cancel: false, redirectURL: site.url });
      return;
    }

    callback({ cancel: false });
  });

  /*
    The log's other half: what happened to the requests that were allowed
    through.
  */
  sess.webRequest.onCompleted(
    { urls: ["*://*/*"] },
    (details) => {
      const start = startedAt.get(details.id);
      startedAt.delete(details.id);
      recordRequest({
        url: details.url,
        method: details.method,
        status: details.statusCode,
        resourceType: details.resourceType,
        durationMs: start === undefined ? null : Date.now() - start,
        error: null,
        blocked: false,
      });
    },
  );

  sess.webRequest.onErrorOccurred({ urls: ["*://*/*"] }, (details) => {
    const start = startedAt.get(details.id);
    startedAt.delete(details.id);
    recordRequest({
      url: details.url,
      method: details.method,
      status: null,
      resourceType: details.resourceType,
      durationMs: start === undefined ? null : Date.now() - start,
      error: details.error,
      blocked: false,
    });
  });

  /*
    Response headers.

    Two services wanted to rewrite response headers - the security policy
    (Referrer-Policy, DNT, GPC) and the ad blocker (stripping
    X-Powered-By and friends). For the same reason as above, only one of them
    could ever have run.
  */
  sess.webRequest.onHeadersReceived(filter, (details, callback) => {
    const p = policies_();
    const base = p.applyHeaderPolicy(details.responseHeaders ?? {});
    callback({ responseHeaders: p.stripFingerprintHeaders(base) });
  });
}
