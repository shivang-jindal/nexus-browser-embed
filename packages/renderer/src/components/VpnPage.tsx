import { useCallback, useEffect, useState } from "react";
import { nexus } from "../lib/api";
import { TunnelPanel } from "./TunnelPanel";

/**
 * VPN hub.
 *
 * Replaces the Proton-only page with something provider-neutral, because
 * almost nobody uses one VPN and most of them support more than one protocol.
 *
 * The page is organised around what Nexus can actually do: find a provider that
 * hands out a config, read that config, hand it to whatever client is installed,
 * and — the one part Nexus owns outright — route through it and hold the kill
 * switch. It never claims to be connected to something it has not verified.
 */

type Protocol =
  | "wireguard"
  | "openvpn"
  | "ikev2"
  | "l2tp"
  | "pptp"
  | "socks5"
  | "warp";

type Provider = {
  id: string;
  name: string;
  freeTier: string;
  protocols: Protocol[];
  whereToFind: string;
  note?: string;
  site: string;
};

type Tool = {
  id: string;
  name: string;
  kind: "cli" | "gui" | "os";
  found: boolean;
  path: string | null;
  version: string | null;
  platforms: Array<"win32" | "darwin" | "linux">;
  hint: string;
};

type Profile = {
  file: string;
  protocol: Protocol;
  name: string;
  remote: string | null;
  summary: string[];
  hasCredential: boolean;
  source: "proton" | "unknown";
  warnings: string[];
};

type Plan = {
  target: { id: string; name: string } | null;
  steps: Array<{
    n: number;
    title: string;
    command: string | null;
    why: string;
    optional?: boolean;
  }>;
  blockers: string[];
  notes: string[];
};

const PROTOCOL_LABEL: Record<Protocol, string> = {
  wireguard: "WireGuard",
  openvpn: "OpenVPN",
  ikev2: "IKEv2",
  l2tp: "L2TP",
  pptp: "PPTP",
  socks5: "SOCKS",
  warp: "WARP",
};

/** Protocols shown struck through and disabled, with the reason. */
const UNSAFE: Protocol[] = ["pptp"];

export function VpnPage({ onNavigate }: { onNavigate: (url: string) => void }) {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [tools, setTools] = useState<Tool[]>([]);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [file, setFile] = useState("");
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<"providers" | "tools" | "connect" | "tunnel">(
    "providers",
  );

  const load = useCallback(() => {
    void nexus.vpn.catalog().then(setProviders).catch(() => {});
    void nexus.vpn.tools().then(setTools).catch(() => {});
  }, []);
  useEffect(load, [load]);

  const installed = tools.filter((t) => t.found);

  const visible = providers.filter((p) => {
    const t = q.trim().toLowerCase();
    if (!t) return true;
    return (
      p.name.toLowerCase().includes(t) ||
      p.protocols.some((x) => x.includes(t)) ||
      p.freeTier.toLowerCase().includes(t)
    );
  });

  const inspect = async (): Promise<void> => {
    setBusy(true);
    setError("");
    setProfile(null);
    setPlan(null);
    try {
      setProfile(await nexus.vpn.parseProfile({ file: file.trim() }));
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5 p-6">
      <header>
        <h1 className="nx-gradient-text-3 text-xl font-bold">VPN</h1>
        <p className="text-[12px] leading-relaxed text-fg-muted">
          Nexus cannot raise a tunnel itself — that needs a privileged system
          driver. What it does is find your config, read it, hand it to the
          client you already have, and enforce the kill switch around it.
        </p>
      </header>

      {/* Installed tooling summary - the single most useful fact here. */}
      <div className="nx-frame px-3 py-2 text-[12px]">
        <span className="text-fg-muted">Ready to use on this machine: </span>
        {installed.length === 0 ? (
          <span className="text-accent">nothing yet</span>
        ) : (
          <span className="text-accent">
            {installed.map((t) => t.name).join(", ")}
          </span>
        )}
      </div>

      <div className="flex gap-1 border-b border-border">
        {(
          [
            ["providers", "Providers"],
            ["tools", "Installed clients"],
            ["connect", "Connect"],
            ["tunnel", "Routing & kill switch"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className="px-3 py-2 text-[12.5px] transition-colors"
            style={{
              color: tab === id ? "rgb(var(--nx-accent))" : "rgb(var(--nx-fg-muted))",
              borderBottom:
                tab === id ? "1px solid rgb(var(--nx-accent))" : "1px solid transparent",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {/* ------------------------- providers ------------------------- */}
      {tab === "providers" && (
        <>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search providers or protocols, e.g. wireguard"
            aria-label="Search VPN providers"
            className="nx-field h-9 w-full px-3 text-[12.5px]"
          />

          <div className="space-y-2">
            {visible.map((p) => (
              <div key={p.id} className="nx-frame px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-semibold">{p.name}</span>
                  <span className="flex flex-wrap gap-1">
                    {p.protocols.map((proto) => (
                      <span
                        key={proto}
                        className="rounded border px-1.5 text-[10px]"
                        style={{
                          borderColor: UNSAFE.includes(proto)
                            ? "rgb(var(--nx-danger) / 0.5)"
                            : "rgb(var(--nx-border))",
                          color: UNSAFE.includes(proto)
                            ? "rgb(var(--nx-danger))"
                            : "rgb(var(--nx-fg-muted))",
                          textDecoration: UNSAFE.includes(proto)
                            ? "line-through"
                            : undefined,
                        }}
                      >
                        {PROTOCOL_LABEL[proto]}
                      </span>
                    ))}
                  </span>
                </div>

                <p className="mt-1 text-[11.5px] text-fg-muted">{p.freeTier}</p>
                <p className="mt-1 text-[11.5px]">
                  <span className="text-fg-muted">Get the config: </span>
                  {p.whereToFind}
                </p>
                {p.note && (
                  <p className="mt-1 text-[11px] text-fg-muted">{p.note}</p>
                )}

                <div className="mt-2 flex gap-2">
                  <a
                    href={p.site}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="nx-btn nx-btn-ghost px-2.5 py-1 text-[11.5px]"
                  >
                    Open site
                  </a>
                  <button
                    onClick={() => {
                      setTab("connect");
                      setFile("");
                    }}
                    className="nx-btn nx-btn-ghost px-2.5 py-1 text-[11.5px]"
                  >
                    I have a config
                  </button>
                </div>
              </div>
            ))}
          </div>

          <p className="text-[11px] text-fg-muted">
            Providers change their tiers and their file formats. Nothing here is
            an endorsement, and Nexus ships no credentials for any of them.
          </p>
        </>
      )}

      {/* --------------------------- tools --------------------------- */}
      {tab === "tools" && (
        <div className="space-y-1">
          {tools.map((t) => (
            <div
              key={t.id}
              className="flex items-start gap-2 border-b border-border/40 py-2 last:border-0"
            >
              <span
                className="mt-[3px] text-[11px]"
                style={{
                  color: t.found
                    ? "rgb(var(--nx-accent))"
                    : "rgb(var(--nx-fg-muted))",
                }}
              >
                {t.found ? "✓" : "✕"}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[12.5px]">
                  {t.name}{" "}
                  <span className="text-[10px] text-fg-muted">({t.kind})</span>
                </p>
                <p className="text-[11px] text-fg-muted">{t.hint}</p>
                {t.path && (
                  <p className="truncate font-mono text-[10px] text-fg-muted">
                    {t.path}
                    {t.version ? ` · ${t.version}` : ""}
                  </p>
                )}
              </div>
            </div>
          ))}
          <button
            onClick={load}
            className="nx-btn nx-btn-ghost mt-3 px-3 py-2 text-[12px]"
          >
            Rescan
          </button>
        </div>
      )}

      {/* -------------------------- connect -------------------------- */}
      {tab === "connect" && (
        <>
          <div>
            <h2 className="mb-1 text-[14px] font-semibold">Read a config</h2>
            <p className="mb-3 text-[11.5px] text-fg-muted">
              Point Nexus at a <code className="text-accent">.conf</code>{" "}
              (WireGuard) or <code className="text-accent">.ovpn</code>{" "}
              (OpenVPN). Secrets are read only to confirm they exist — never
              copied out or logged.
            </p>
            <div className="flex gap-2">
              <input
                value={file}
                onChange={(e) => setFile(e.target.value)}
                placeholder="C:\\Users\\you\\Downloads\\proton.conf"
                aria-label="VPN profile path"
                className="nx-field h-9 min-w-0 flex-1 px-3 font-mono text-[11.5px]"
              />
              <button
                disabled={busy || !file.trim()}
                onClick={() => void inspect()}
                className="nx-btn nx-btn-primary h-9 shrink-0 px-4 text-[12px] disabled:opacity-50"
              >
                Read
              </button>
            </div>
          </div>

          {error && (
            <p
              className="nx-frame px-3 py-2 text-[12px]"
              style={{ color: "rgb(var(--nx-danger))" }}
              role="alert"
            >
              {error}
            </p>
          )}

          {profile && (
            <section className="nx-frame nx-wire-corners p-3">
              <div className="flex items-center gap-2">
                <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[10.5px] font-bold text-accent">
                  {PROTOCOL_LABEL[profile.protocol]}
                </span>
                <span className="truncate text-[13px] font-semibold">
                  {profile.name}
                </span>
                {profile.source !== "unknown" && (
                  <span className="rounded border border-accent/40 px-1.5 py-0.5 text-[10px] text-accent">
                    {profile.source === "proton" ? "Proton export" : profile.source}
                  </span>
                )}
              </div>

              <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11.5px]">
                {profile.summary.map((line, i) => {
                  const at = line.indexOf(":");
                  return (
                    <div key={i} className="contents">
                      <dt className="text-fg-muted">{line.slice(0, at)}</dt>
                      <dd className="truncate font-mono text-[10.5px]">
                        {line.slice(at + 1).trim()}
                      </dd>
                    </div>
                  );
                })}
              </dl>

              {profile.warnings.map((w, i) => (
                <p
                  key={i}
                  className="mt-2 px-2.5 py-1.5 text-[11.5px]"
                  style={{ color: "rgb(var(--nx-warning))" }}
                >
                  {w}
                </p>
              ))}

              <button
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError("");
                  try {
                    setPlan(await nexus.vpn.plan({ file: profile.file }));
                  } catch (err) {
                    setError(String(err instanceof Error ? err.message : err));
                  } finally {
                    setBusy(false);
                  }
                }}
                className="nx-btn nx-btn-primary mt-3 px-4 py-2 text-[12px] disabled:opacity-50"
              >
                Show me how to connect
              </button>
            </section>
          )}

          {plan && (
            <section className="nx-frame nx-wire-corners p-3">
              <h3 className="mb-2 text-[13px] font-semibold">
                Connect
                {plan.target && (
                  <span className="ml-2 text-[11px] font-normal text-fg-muted">
                    using {plan.target.name}
                  </span>
                )}
              </h3>

              {plan.blockers.map((b, i) => (
                <p
                  key={`b${i}`}
                  className="mb-2 px-2.5 py-2 text-[11.5px]"
                  style={{
                    color: "rgb(var(--nx-danger))",
                    border: "1px solid rgb(var(--nx-danger) / 0.4)",
                  }}
                >
                  {b}
                </p>
              ))}

              <ol className="space-y-3">
                {plan.steps.map((s) => (
                  <li key={s.n}>
                    <p className="text-[12.5px] font-medium">
                      {s.n}. {s.title}
                      {s.optional && (
                        <span className="ml-1.5 text-[10.5px] font-normal text-fg-muted">
                          optional
                        </span>
                      )}
                    </p>
                    {s.command && (
                      <pre className="nx-scrollbar-x mt-1 overflow-x-auto rounded border border-border bg-surface-2 px-2.5 py-1.5 font-mono text-[11px]">
                        {s.command}
                      </pre>
                    )}
                    <p className="mt-1 text-[11px] text-fg-muted">{s.why}</p>
                  </li>
                ))}
              </ol>

              {plan.notes.map((n, i) => (
                <p key={i} className="mt-2 text-[11px] text-fg-muted">
                  {n}
                </p>
              ))}

              <p className="mt-3 border-t border-border/40 pt-2 text-[11px] text-fg-muted">
                Nexus shows these commands rather than running them. Spawning a
                VPN client from the browser would let a downloaded file
                reconfigure your network with no confirmation.
              </p>
            </section>
          )}
        </>
      )}

      {/* --------------------------- routing --------------------------- */}
      {tab === "tunnel" && <TunnelPanel onNavigate={onNavigate} />}
    </div>
  );
}