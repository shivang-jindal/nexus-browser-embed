import fs from "node:fs/promises";
import { registerIpc } from "../ipc-registry";
import { getTunnelState, setTunnel, isValidProxy } from "../services/tunnel";
import { sessionForProfile } from "../browser/window-controller";
import { PROVIDERS } from "../services/vpn/catalog";
import { parseProfile } from "../services/vpn/profiles";
import { scanTools } from "../services/vpn/tools";
import { buildPlan } from "../services/vpn/plan";

/**
 * VPN.
 *
 * Nexus cannot raise a tunnel itself - that needs a privileged kernel driver -
 * so this does the parts that are real and useful:
 *
 *   - a directory of providers that hand out manual configs
 *   - detection of every VPN client and CLI installed on the machine
 *   - parsing of WireGuard, OpenVPN and IKEv2 profiles, without ever surfacing
 *     a secret
 *   - a step-by-step plan with the exact command for the installed client
 *
 * What Nexus *does* own is enforcement: routing, the kill switch and split
 * tunnelling. Those are applied here, and they are the part that actually
 * prevents traffic leaking when a tunnel drops.
 */

async function readText(file: string): Promise<string> {
  const resolved = file.trim();
  if (!resolved) throw new Error("No file chosen.");
  return fs.readFile(resolved, "utf8");
}

export function registerVpnHandlers(ctx: { profileId: string }): void {
  registerIpc("vpn:catalog", () =>
    PROVIDERS.map((p) => ({
      id: p.id,
      name: p.name,
      freeTier: p.freeTier,
      protocols: p.protocols,
      whereToFind: p.whereToFind,
      note: p.note,
      site: p.site,
    })),
  );

  registerIpc("vpn:tools", () => scanTools());

  registerIpc("vpn:parseProfile", async (_e, input) => {
    const parsed = parseProfile(await readText(input.file), input.file);
    return {
      file: parsed.file,
      protocol: parsed.protocol,
      name: parsed.name,
      remote: parsed.remote,
      summary: parsed.summary,
      hasCredential: parsed.hasCredential,
      source: parsed.source,
      warnings: parsed.warnings,
    };
  });

  registerIpc("vpn:plan", async (_e, input) => {
    const profile = parseProfile(await readText(input.file), input.file);
    const tools = await scanTools();
    const plan = buildPlan(profile, tools);
    return {
      target: plan.target,
      steps: plan.steps,
      blockers: plan.blockers,
      notes: plan.notes,
    };
  });

  registerIpc("vpn:status", () => getTunnelState());

  registerIpc("vpn:connect", (_e, input) => {
    const current = getTunnelState();
    const proxyUrl = current.proxyUrl ?? defaultProxyFor(input.region);
    if (proxyUrl && !isValidProxy(proxyUrl)) {
      throw new Error(`Invalid tunnel proxy URL: ${proxyUrl}`);
    }
    return setTunnel(
      {
        mode: proxyUrl ? "proxy" : "external-app",
        proxyUrl,
        bypass: current.bypass,
        killSwitch: current.killSwitch,
      },
      sessionForProfile(ctx.profileId),
    );
  });

  registerIpc("vpn:disconnect", () =>
    setTunnel(
      {
        mode: "off",
        proxyUrl: null,
        bypass: getTunnelState().bypass,
        killSwitch: false,
      },
      sessionForProfile(ctx.profileId),
    ),
  );

  registerIpc("vpn:configure", (_e, input) => {
    if (input.proxyUrl && !isValidProxy(input.proxyUrl)) {
      throw new Error(`Invalid tunnel proxy URL: ${input.proxyUrl}`);
    }
    return setTunnel(
      {
        mode: input.mode,
        proxyUrl: input.proxyUrl ?? null,
        bypass: input.bypass ?? [],
        killSwitch: input.killSwitch ?? true,
      },
      sessionForProfile(ctx.profileId),
    );
  });
}

/** SOCKS endpoint the user's tunnel client is expected to expose. */
function defaultProxyFor(region: string): string {
  return region && region !== "auto"
    ? `socks5://127.0.0.1:${1080}`
    : `socks5://127.0.0.1:${1080}`;
}

