import { useCallback, useEffect, useState } from "react";
import { nexus } from "../lib/api";

/**
 * Profiles.
 *
 * Switching replaces the window rather than reloading it, so this page closes
 * itself as part of the switch - there is nothing left to show once the old
 * window is gone.
 */

type Profile = {
  id: string;
  name: string;
  email: string | null;
  avatar: string | null;
  color: string;
  isDefault: boolean;
  syncEnabled: boolean;
  themeId: string | null;
  createdAt: Date;
};

export function ProfilesPage() {
  const [rows, setRows] = useState<Profile[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(() => {
    void nexus.profiles.list().then(setRows).catch(() => {});
  }, []);
  useEffect(load, [load]);

  const active = rows.find((r) => r.isDefault);

  return (
    <div className="mx-auto max-w-2xl space-y-5 p-6">
      <header>
        <h1 className="nx-gradient-text-3 text-xl font-bold">Profiles</h1>
        <p className="text-[12px] text-fg-muted">
          Each profile has its own cookies, saved passwords, history, themes
          and workspaces. Nothing is shared between them.
        </p>
      </header>

      {active && (
        <p className="text-[11.5px] text-fg-muted">
          Currently using <strong className="text-fg">{active.name}</strong>.
        </p>
      )}

      {error && (
        <p className="nx-frame px-3 py-2 text-[12px]" style={{ color: "rgb(var(--nx-danger))" }}>
          {error}
        </p>
      )}

      <div className="space-y-2">
        {rows.map((p) => (
          <ProfileRow
            key={p.id}
            profile={p}
            isActive={p.isDefault}
            busy={busy === p.id}
            canDelete={rows.length > 1}
            onSwitch={async () => {
              setBusy(p.id);
              setError("");
              try {
                await nexus.profiles.switchTo({ id: p.id });
              } catch (err) {
                setError(String(err instanceof Error ? err.message : err));
                setBusy(null);
              }
            }}
            onRename={async (next) => {
              const updated = await nexus.profiles.update({
                id: p.id,
                patch: { name: next },
              });
              // The handler returns one profile, so splice it into the list
              // rather than replacing the whole array with a single object.
              setRows((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
            }}
            onDelete={async () => {
              setError("");
              const ok = await nexus.dialogs.confirm({
                title: `Delete "${p.name}"?`,
                message:
                  "Its cookies, history and saved passwords are removed. Bookmarks stay.",
              });
              if (!ok) return;
              try {
                await nexus.profiles.delete({ id: p.id });
                load();
              } catch (err) {
                setError(String(err instanceof Error ? err.message : err));
              }
            }}
          />
        ))}
      </div>

      <div className="nx-frame nx-wire-corners p-3">
        <h2 className="mb-2 text-[13px] font-semibold">New profile</h2>
        <div className="flex gap-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void create()}
            placeholder="Profile name"
            aria-label="New profile name"
            className="nx-field h-9 min-w-0 flex-1 px-3 text-[12.5px]"
          />
          <button
            disabled={!name.trim()}
            onClick={() => void create()}
            className="nx-btn nx-btn-primary h-9 shrink-0 px-4 text-[12.5px] disabled:opacity-50"
          >
            Create &amp; switch
          </button>
        </div>
        <p className="mt-2 text-[10.5px] text-fg-muted">
          A new profile starts empty and switches to immediately.
        </p>
      </div>
    </div>
  );

  async function create(): Promise<void> {
    if (!name.trim()) return;
    setError("");
    try {
      await nexus.profiles.create({ name: name.trim() });
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    }
  }
}

function ProfileRow({
  profile,
  isActive,
  busy,
  canDelete,
  onSwitch,
  onRename,
  onDelete,
}: {
  profile: Profile;
  isActive: boolean;
  busy: boolean;
  canDelete: boolean;
  onSwitch: () => void;
  onRename: (name: string) => Promise<void>;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(profile.name);

  return (
    <div className="nx-frame flex items-center gap-3 px-3 py-2.5">
      <span
        className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[13px] font-bold text-black"
        style={{ background: profile.color }}
        aria-hidden
      >
        {profile.name.charAt(0).toUpperCase()}
      </span>

      <div className="min-w-0 flex-1">
        {editing ? (
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              setEditing(false);
              if (draft.trim() && draft !== profile.name) void onRename(draft.trim());
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") {
                setDraft(profile.name);
                setEditing(false);
              }
            }}
            aria-label="Profile name"
            className="nx-field h-7 w-full px-2 text-[12.5px]"
          />
        ) : (
          <p className="truncate text-[13px] font-medium">{profile.name}</p>
        )}
        <p className="truncate text-[10.5px] text-fg-muted">
          {profile.email ?? (isActive ? "In use" : "No account")}
        </p>
      </div>

      {isActive ? (
        <span className="shrink-0 text-[11px] text-accent">Current</span>
      ) : (
        <button
          disabled={busy}
          onClick={onSwitch}
          className="nx-btn nx-btn-primary h-8 shrink-0 px-3 text-[12px] disabled:opacity-50"
        >
          {busy ? "Switching…" : "Switch"}
        </button>
      )}

      <button
        className="nx-btn nx-btn-ghost h-7 w-7 shrink-0 text-[11px]"
        aria-label={`Rename ${profile.name}`}
        onClick={() => setEditing(true)}
      >
        ✎
      </button>

      <button
        className="nx-btn nx-btn-ghost h-7 w-7 shrink-0 text-[11px] disabled:opacity-30"
        style={{ color: "rgb(var(--nx-danger))" }}
        disabled={!canDelete || isActive}
        aria-label={`Delete ${profile.name}`}
        title={isActive ? "Switch away before deleting" : "Delete profile"}
        onClick={onDelete}
      >
        ✕
      </button>
    </div>
  );
}