import { useCallback, useEffect, useState } from "react";
import { nexus } from "../lib/api";

/**
 * Data and passwords.
 *
 * One place for the two things a user is most anxious about losing - their
 * vault and their stored site data - plus the controls to back them up and
 * destroy them. Every destructive action is behind a typed confirmation that
 * names what is about to be destroyed, because "clear" buttons that do not say
 * what they clear are how people lose work.
 */

type PasswordView = {
  id: string;
  origin: string;
  username: string;
  masked: string;
  displayName: string | null;
};

type SiteRow = {
  origin: string;
  allow_scripts: number;
  allow_media: number;
  allow_notifications: number;
  blocked: number;
};

type VaultStatus = {
  enabled: boolean;
  backend: "safeStorage" | "derived";
  encryptedSecrets: number;
  vaultLocation: string;
};

type OsInfo = {
  platform: string;
  release: string;
  arch: string;
  cpuCount: number;
  totalMemBytes: number;
};

function bytes(n: number): string {
  if (!n) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

/** A destructive button that asks first, and says exactly what it removes. */
function Danger({
  label,
  confirmTitle,
  confirmMessage,
  onConfirm,
}: {
  label: string;
  confirmTitle: string;
  confirmMessage: string;
  onConfirm: () => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      disabled={busy}
      className="nx-btn nx-btn-ghost px-3 py-2 text-[12px]"
      style={{ color: "rgb(var(--nx-danger))" }}
      onClick={async () => {
        const ok = await nexus.dialogs.confirm({
          title: confirmTitle,
          message: confirmMessage,
        });
        if (!ok) return;
        setBusy(true);
        try {
          await onConfirm();
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? "Working…" : label}
    </button>
  );
}

export function DataPage() {
  const [vault, setVault] = useState<VaultStatus | null>(null);
  const [rows, setRows] = useState<PasswordView[]>([]);
  const [sites, setSites] = useState<SiteRow[]>([]);
  const [os, setOs] = useState<OsInfo | null>(null);
  const [storage, setStorage] = useState("");
  const [note, setNote] = useState("");

  const load = useCallback(() => {
    void nexus.vault.status().then(setVault).catch(() => {});
    void nexus.vault.list().then(setRows).catch(() => {});
    void nexus.security.sites().then(setSites).catch(() => {});
    void nexus.os.info().then(setOs).catch(() => {});
  }, []);
  useEffect(load, [load]);

  const refreshRows = async (): Promise<void> => {
    setRows(await nexus.vault.list());
  };

  const refreshSites = async (): Promise<void> => {
    setSites(await nexus.security.sites());
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5 p-6">
      <header>
        <h1 className="nx-gradient-text-3 text-xl font-bold">Data &amp; passwords</h1>
        <p className="text-[12px] text-fg-muted">
          Your vault and everything this browser has recorded about the sites you
          have visited.
        </p>
      </header>

      {note && (
        <p className="nx-frame px-3 py-2 text-[12px] text-accent" role="status">
          {note}
        </p>
      )}

      {/* ------------------------- vault ------------------------- */}
      <section className="nx-frame nx-wire-corners p-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-[14px] font-semibold">Password vault</h2>
          {vault && (
            <span className="text-[11px] text-fg-muted">
              {vault.encryptedSecrets} encrypted · {vault.backend}
            </span>
          )}
        </div>

        {vault && vault.backend === "derived" && (
          <p
            className="mb-3 px-3 py-2 text-[12px]"
            style={{ color: "rgb(var(--nx-danger))" }}
          >
            The operating system keychain is unavailable, so the vault fell back
            to a derived key. Records are still encrypted, but the key lives in
            the same place as the data it protects.
          </p>
        )}

        <div className="mb-4 flex flex-wrap gap-2">
          <button
            className="nx-btn nx-btn-ghost px-3 py-2 text-[12px]"
            onClick={async () => {
              const { reencrypted } = await nexus.vault.rotateKey();
              setNote(`Vault key rotated; ${reencrypted} records re-encrypted.`);
              load();
            }}
          >
            Rotate key
          </button>
          <Danger
            label="Delete vault"
            confirmTitle="Delete every saved password?"
            confirmMessage="All credentials are destroyed. This cannot be undone."
            onConfirm={async () => {
              await nexus.vault.destroy();
              setNote("Vault destroyed.");
              load();
            }}
          />
        </div>

        <VaultBackup onNote={setNote} />
      </section>

      {/* ---------------------- saved logins --------------------- */}
      <section className="nx-frame nx-wire-corners p-4">
        <h2 className="mb-3 text-[14px] font-semibold">Saved logins</h2>
        {rows.length === 0 && (
          <p className="text-[12px] text-fg-muted">
            Nothing saved yet. Nexus offers to store a login the first time you
            sign in to a site.
          </p>
        )}
        {rows.map((p) => (
          <PasswordRow key={p.id} row={p} onChanged={refreshRows} />
        ))}
      </section>

      {/* ------------------------ site data ----------------------- */}
      <section className="nx-frame nx-wire-corners p-4">
        <h2 className="mb-1 text-[14px] font-semibold">Site permissions</h2>
        <p className="mb-3 text-[11.5px] text-fg-muted">
          Per-site grants and blocks. Forgetting an entry removes the decision -
          the site asks again next time.
        </p>
        <div className="mb-4 flex flex-wrap gap-2">
          <Danger
            label="Forget all site permissions"
            confirmTitle="Forget every site permission?"
            confirmMessage="All per-site grants and blocks are removed."
            onConfirm={async () => {
              await nexus.security.clearSites({});
              setNote("All site permissions cleared.");
              await refreshSites();
            }}
          />
        </div>

        {sites.length === 0 && (
          <p className="text-[12px] text-fg-muted">No site decisions recorded.</p>
        )}
        {sites.map((s) => {
          const allowed = [
            s.allow_scripts ? "scripts" : "",
            s.allow_media ? "media" : "",
            s.allow_notifications ? "notifications" : "",
          ].filter(Boolean);
          return (
            <div
              key={s.origin}
              className="flex items-center gap-3 border-b border-border/40 py-2 last:border-0"
            >
              <span className="min-w-0 flex-1 truncate text-[12.5px]">{s.origin}</span>
              {s.blocked > 0 ? (
                <span className="text-[10px]" style={{ color: "rgb(var(--nx-danger))" }}>
                  blocked
                </span>
              ) : allowed.length > 0 ? (
                <span className="text-[10px] text-accent">{allowed.join(", ")}</span>
              ) : (
                <span className="text-[10px] text-fg-muted">default</span>
              )}
              <button
                className="nx-btn nx-btn-ghost h-6 w-6 text-[11px]"
                aria-label={`Forget permissions for ${s.origin}`}
                onClick={async () => {
                  await nexus.security.clearSites({ origin: s.origin });
                  await refreshSites();
                }}
              >
                ✕
              </button>
            </div>
          );
        })}
      </section>

      {/* ------------------------- storage ------------------------ */}
      <section className="nx-frame nx-wire-corners p-4">
        <h2 className="mb-3 text-[14px] font-semibold">Storage</h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[12px]">
          <dt className="text-fg-muted">Profile</dt>
          <dd className="truncate font-mono text-[11px]">{storage || "…"}</dd>
          {os && (
            <>
              <dt className="text-fg-muted">System</dt>
              <dd>
                {os.platform} {os.release} · {os.arch} · {os.cpuCount} cores
              </dd>
              <dt className="text-fg-muted">Memory</dt>
              <dd>{bytes(os.totalMemBytes)}</dd>
            </>
          )}
        </dl>
        <button
          className="nx-btn nx-btn-ghost mt-3 px-3 py-2 text-[12px]"
          onClick={async () => {
            // `revealStorage` already opens the folder in the OS file manager;
            // opening the returned path again showed two windows.
            const { path } = await nexus.security.revealStorage();
            setStorage(path);
          }}
        >
          Show profile folder
        </button>
      </section>
    </div>
  );
}

/* --------------------------- vault backup --------------------------- */

function VaultBackup({ onNote }: { onNote: (s: string) => void }) {
  const [pass, setPass] = useState("");
  const [importPath, setImportPath] = useState("");
  const [importPass, setImportPass] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <div className="grid gap-4 border-t border-border/40 pt-4 sm:grid-cols-2">
      <div>
        <h3 className="mb-1 text-[12.5px] font-semibold">Back up</h3>
        <p className="mb-2 text-[11px] text-fg-muted">
          Writes an encrypted file. The passphrase is the only way in and is
          never stored, so a lost passphrase means a lost backup.
        </p>
        <div className="flex gap-2">
          <input
            type="password"
            value={pass}
            onChange={(e) => setPass(e.target.value)}
            placeholder="Passphrase"
            aria-label="Backup passphrase"
            className="nx-field h-9 min-w-0 flex-1 px-3 text-[12px]"
          />
          <button
            disabled={busy || pass.length === 0}
            className="nx-btn nx-btn-primary px-3 py-2 text-[12px] disabled:opacity-50"
            onClick={async () => {
              setBusy(true);
              try {
                const { file } = await nexus.vault.export({ passphrase: pass });
                setPass("");
                onNote(`Encrypted backup written to ${file}`);
              } catch (err) {
                onNote(`Backup failed: ${String(err)}`);
              } finally {
                setBusy(false);
              }
            }}
          >
            Export
          </button>
        </div>
      </div>

      <div>
        <h3 className="mb-1 text-[12.5px] font-semibold">Restore</h3>
        <p className="mb-2 text-[11px] text-fg-muted">
          Merges a backup into the current vault. Existing entries are kept.
        </p>
        <div className="space-y-2">
          <input
            value={importPath}
            onChange={(e) => setImportPath(e.target.value)}
            placeholder="Path to a .nexusvault file"
            aria-label="Backup file path"
            className="nx-field h-9 w-full px-3 font-mono text-[11px]"
          />
          <div className="flex gap-2">
            <input
              type="password"
              value={importPass}
              onChange={(e) => setImportPass(e.target.value)}
              placeholder="Passphrase"
              aria-label="Restore passphrase"
              className="nx-field h-9 min-w-0 flex-1 px-3 text-[12px]"
            />
            <button
              disabled={busy || !importPath || importPass.length === 0}
              className="nx-btn nx-btn-primary px-3 py-2 text-[12px] disabled:opacity-50"
              onClick={async () => {
                setBusy(true);
                try {
                  const { imported } = await nexus.vault.import({
                    file: importPath,
                    passphrase: importPass,
                  });
                  setImportPass("");
                  onNote(
                    `Restored ${imported} credential${imported === 1 ? "" : "s"}.`,
                  );
                } catch (err) {
                  onNote(`Restore failed: ${String(err)}`);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Import
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* --------------------------- one credential --------------------------- */

function PasswordRow({
  row,
  onChanged,
}: {
  row: PasswordView;
  onChanged: () => Promise<void>;
}) {
  const [name, setName] = useState(row.displayName ?? row.origin);
  const [user, setUser] = useState(row.username);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border/40 py-2.5 last:border-0">
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-accent/12 text-[11px] font-bold text-accent">
        {row.origin.charAt(0).toUpperCase()}
      </span>

      <div className="min-w-[140px] flex-1">
        <input
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setDirty(true);
          }}
          aria-label="Site name"
          className="nx-field h-7 w-full px-2 text-[12px] font-medium"
        />
        <p className="truncate px-1 text-[10px] text-fg-muted">{row.origin}</p>
      </div>

      <input
        value={user}
        onChange={(e) => {
          setUser(e.target.value);
          setDirty(true);
        }}
        aria-label="Username"
        className="nx-field h-7 w-[150px] px-2 text-[12px]"
      />

      <code className="w-[92px] shrink-0 truncate font-mono text-[11px] text-fg-muted">
        {revealed ?? row.masked}
      </code>

      {dirty && (
        <button
          className="nx-btn nx-btn-primary px-2 py-1.5 text-[11px]"
          onClick={async () => {
            await nexus.vault.update({
              id: row.id,
              patch: { username: user, displayName: name },
            });
            setDirty(false);
            await onChanged();
          }}
        >
          Save
        </button>
      )}

      <button
        className="nx-btn nx-btn-ghost h-7 px-2 text-[11px]"
        onClick={async () => {
          if (revealed !== null) {
            setRevealed(null);
            return;
          }
          const { password } = await nexus.vault.reveal({ id: row.id });
          setRevealed(password);
          // Hide again shortly: a password left on screen is a password read by
          // whoever walks past.
          setTimeout(() => setRevealed(null), 15_000);
        }}
      >
        {revealed !== null ? "Hide" : "Show"}
      </button>

      <button
        className="nx-btn nx-btn-ghost h-7 w-7 text-[11px]"
        aria-label={`Delete ${row.username} at ${row.origin}`}
        style={{ color: "rgb(var(--nx-danger))" }}
        onClick={async () => {
          const ok = await nexus.dialogs.confirm({
            title: "Delete this password?",
            message: `${row.username} at ${row.origin} is removed from the vault.`,
          });
          if (!ok) return;
          await nexus.vault.delete({ id: row.id });
          await onChanged();
        }}
      >
        ✕
      </button>
    </div>
  );
}