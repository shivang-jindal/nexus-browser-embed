import { useCallback, useEffect, useState } from "react";
import { nexus } from "../lib/api";

/**
 * Tunnel routing.
 *
 * This is the part of the VPN page that Nexus genuinely owns. It cannot raise a
 * tunnel - that needs a privileged kernel driver - but once a client is
 * connected it can point every profile session at the client's local proxy and,
 * critically, enforce the kill switch when that proxy disappears.
 *
 * The Proton detection below is kept because Proton's client is the one that
 * exposes a documented local SOCKS port, and knowing which ports are actually
 * listening is the difference between "here is a command to run" and "here is
 * the command for the thing you already have running".
 */

type Status = {
  clients: Array<{ id: string; name: string; found: boolean; path: string | null }>;
  proxies: Array<{ port: number; open: boolean }>;
  suggestedProxy: string | null;
  canRaiseTunnel: boolean;
  verdict: string;
};

type Tunnel = {
  connected: boolean;
  mode: "off" | "proxy" | "external-app";
  proxyUrl: string | null;
  bypass: string[];
  killSwitch: boolean;
  exitLabel: string | null;
  lastError: string | null;
};

export function TunnelPanel({ onNavigate }: { onNavigate: (url: string) => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [tunnel, setTunnel] = useState<Tunnel | null>(null);
  const [proxy, setProxy] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    void nexus.proton
      .status()
      .then((s) => {
        setStatus(s);
        // Only prefill; never overwrite something the user typed.
        if (s.suggestedProxy) setProxy((cur) => cur || s.suggestedProxy!);
      })
      .catch(() => {});
    void nexus.vpn.status().then(setTunnel).catch(() => {});
  }, []);
  useEffect(load, [load]);

  const act = async (fn: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    setError("");
    try {
      await fn();
      setTunnel(await nexus.vpn.status());
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* --------------------------- verdict --------------------------- */}
      <section className="nx-frame nx-wire-corners p-4">
        <h2 className="mb-2 text-[14px] font-semibold">What I found</h2>
        {status ? (
          <>
            <p className="text-[12.5px] leading-relaxed text-fg-muted">
              {status.verdict}
            </p>

            <div className="mt-3 space-y-1">
              {status.clients.map((c) => (
                <div key={c.id} className="flex items-center gap-2 text-[12px]">
                  <span
                    className="text-[11px]"
                    style={{
                      color: c.found
                        ? "rgb(var(--nx-accent))"
                        : "rgb(var(--nx-fg-muted))",
                    }}
                  >
                    {c.found ? "✓" : "✕"}
                  </span>
                  <span className="flex-1">{c.name}</span>
                  {c.path && (
                    <span className="truncate font-mono text-[10px] text-fg-muted">
                      {c.path}
                    </span>
                  )}
                </div>
              ))}
            </div>

            <div className="mt-3 flex flex-wrap gap-2 border-t border-border/40 pt-3">
              <span className="text-[11px] text-fg-muted">
                Local proxy ports:
              </span>
              {status.proxies.map((p) => (
                <span
                  key={p.port}
                  className="rounded border px-1.5 text-[10.5px]"
                  style={{
                    borderColor: p.open
                      ? "rgb(var(--nx-accent) / 0.5)"
                      : "rgb(var(--nx-border))",
                    color: p.open
                      ? "rgb(var(--nx-accent))"
                      : "rgb(var(--nx-fg-muted))",
                  }}
                >
                  {p.port} {p.open ? "open" : "closed"}
                </span>
              ))}
            </div>
          </>
        ) : (
          <p className="text-[12px] text-fg-muted">Looking for clients…</p>
        )}
      </section>

      {/* --------------------------- routing --------------------------- */}
      <section className="nx-frame nx-wire-corners p-4">
        <h2 className="mb-1 text-[14px] font-semibold">Route through a proxy</h2>
        <p className="mb-3 text-[11.5px] text-fg-muted">
          When your VPN client is exposing a local SOCKS proxy, Nexus sends every
          profile session through it — and blocks traffic outright if the proxy
          vanishes, rather than quietly falling back to the normal connection.
          That kill switch is the part Nexus enforces itself.
        </p>

        <div className="flex gap-2">
          <input
            value={proxy}
            onChange={(e) => setProxy(e.target.value)}
            placeholder="socks5://127.0.0.1:1080"
            aria-label="Proxy URL"
            className="nx-field h-9 min-w-0 flex-1 px-3 font-mono text-[11.5px]"
          />
          <button
            disabled={busy || !proxy.trim()}
            onClick={() =>
              void act(() =>
                nexus.vpn.configure({
                  mode: "proxy",
                  proxyUrl: proxy.trim(),
                  bypass: tunnel?.bypass ?? [],
                  killSwitch: true,
                }),
              )
            }
            className="nx-btn nx-btn-primary h-9 shrink-0 px-4 text-[12px] disabled:opacity-50"
          >
            Apply
          </button>
        </div>

        {error && (
          <p
            className="mt-3 px-2.5 py-2 text-[12px]"
            style={{ color: "rgb(var(--nx-danger))" }}
            role="alert"
          >
            {error}
          </p>
        )}

        {/* Current routing state, from the tunnel service rather than the form. */}
        {tunnel && (
          <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-border/40 pt-3 text-[11.5px]">
            <span>
              <span className="text-fg-muted">Mode: </span>
              {tunnel.mode}
            </span>
            <span>
              <span className="text-fg-muted">Kill switch: </span>
              <span
                style={{
                  color: tunnel.killSwitch
                    ? "rgb(var(--nx-accent))"
                    : "rgb(var(--nx-warning))",
                }}
              >
                {tunnel.killSwitch ? "on" : "off"}
              </span>
            </span>
            {tunnel.exitLabel && (
              <span className="text-fg-muted">via {tunnel.exitLabel}</span>
            )}
            {tunnel.lastError && (
              <span style={{ color: "rgb(var(--nx-danger))" }}>
                {tunnel.lastError}
              </span>
            )}

            <div className="ml-auto flex gap-2">
              <button
                disabled={busy || tunnel.connected}
                onClick={() => void act(() => nexus.vpn.connect({ region: "auto" }))}
                className="nx-btn nx-btn-ghost px-3 py-1.5 text-[11.5px] disabled:opacity-50"
              >
                Connect
              </button>
              <button
                disabled={busy || !tunnel.connected}
                onClick={() => void act(() => nexus.vpn.disconnect())}
                className="nx-btn nx-btn-ghost px-3 py-1.5 text-[11.5px] disabled:opacity-50"
              >
                Disconnect
              </button>
            </div>
          </div>
        )}

        <button
          onClick={load}
          className="nx-btn nx-btn-ghost mt-3 px-3 py-2 text-[12px]"
        >
          Rescan
        </button>
        <button
          onClick={() => onNavigate("nexus://settings")}
          className="nx-btn nx-btn-ghost mt-3 ml-2 px-3 py-2 text-[12px]"
        >
          Privacy settings
        </button>
      </section>

      {status && (
        <p
          className="px-1 text-[11.5px] leading-relaxed"
          style={{
            color: status.canRaiseTunnel
              ? "rgb(var(--nx-accent))"
              : "rgb(var(--nx-warning))",
          }}
        >
          {status.canRaiseTunnel
            ? "WireGuard tooling was found. Raising the tunnel itself is done by that tool, not by Nexus — Nexus configures routing, the kill switch and split tunnelling around it."
            : "No WireGuard tooling was found. Install WireGuard for Windows, then Nexus can drive it. Nexus will not claim to be connected without it."}
        </p>
      )}
    </div>
  );
}