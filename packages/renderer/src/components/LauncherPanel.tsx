import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { nexus } from "../lib/api";
import {
  IconBookmark,
  IconClock,
  IconDownload,
  IconGlobe,
  IconHome,
  IconKey,
  IconLayout,
  IconLock,
  IconPalette,
  IconPlug,
  IconShield,
  IconShieldCheck,
  IconSliders,
  IconSparkle,
  IconUsers,
} from "./icons";

/**
 * Nexus launcher.
 *
 * The internal pages all exist, but until now the only way onto them was to
 * type `nexus://history` into the omnibox - which is not navigation, it is a
 * debugging trick. This is the entry point users actually expect.
 *
 * Opens on the logo button or Ctrl+Shift+B.
 */

type Tile = { host: string; label: string; icon: ReactNode; hint: string };

const TILES: Tile[] = [
  { host: "newtab", label: "New tab", icon: <IconHome />, hint: "Start again" },
  { host: "history", label: "History", icon: <IconClock />, hint: "Where you have been" },
  { host: "bookmarks", label: "Bookmarks", icon: <IconBookmark />, hint: "Saved pages" },
  { host: "downloads", label: "Downloads", icon: <IconDownload />, hint: "Files and progress" },
  { host: "themes", label: "Themes & wallpaper", icon: <IconPalette />, hint: "Green identities" },
  { host: "workspaces", label: "Spaces", icon: <IconLayout />, hint: "Grouped workspaces" },
  { host: "passwords", label: "Passwords", icon: <IconKey />, hint: "Your vault" },
  { host: "data", label: "Data & privacy", icon: <IconShield />, hint: "Vault, backups, site data" },
  { host: "security", label: "Security", icon: <IconLock />, hint: "Posture and permissions" },
  { host: "profiles", label: "Profiles", icon: <IconUsers />, hint: "Separate identities" },
  { host: "addons", label: "Addons", icon: <IconPlug />, hint: "Extensions" },
  { host: "ai", label: "Assistant", icon: <IconSparkle />, hint: "Ask, with page context" },
  { host: "shield", label: "Shield", icon: <IconShieldCheck />, hint: "Blocking statistics" },
  { host: "vpn", label: "VPN", icon: <IconGlobe />, hint: "Providers, configs, routing" },
  { host: "settings", label: "Settings", icon: <IconSliders />, hint: "Everything else" },
];

export function LauncherPanel({
  open,
  onClose,
  onNavigate,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (url: string) => void;
}) {
  const [q, setQ] = useState("");
  const [cursor, setCursor] = useState(0);

  // Reset per-open so a previous search never leaks into the next visit.
  useEffect(() => {
    if (open) {
      setQ("");
      setCursor(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      const list = filter(q);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setCursor((c) => Math.min(c + 1, list.length - 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setCursor((c) => Math.max(c - 1, 0));
      } else if (e.key === "Enter") {
        e.preventDefault();
        const t = list[cursor];
        if (t) {
          onNavigate(`nexus://${t.host}`);
          onClose();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // `filter` is derived from q, which is in the dep list below via q itself.
  }, [open, q, cursor, onClose, onNavigate]);

  const filter = (term: string): Tile[] => {
    const t = term.trim().toLowerCase();
    if (!t) return TILES;
    return TILES.filter(
      (tile) =>
        tile.label.toLowerCase().includes(t) ||
        tile.host.includes(t) ||
        tile.hint.toLowerCase().includes(t),
    );
  };

  if (!open) return null;
  const list = filter(q);

  return (
    <div
      className="fixed inset-0 z-[190] flex items-start justify-center pt-[14vh]"
      role="dialog"
      aria-label="Nexus launcher"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="nx-glass nx-wire-corners w-[min(560px,92vw)] overflow-hidden px-3 pb-3 pt-2 shadow-2xl">
        <input
          autoFocus
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setCursor(0);
          }}
          placeholder="Search Nexus"
          aria-label="Search Nexus pages"
          className="nx-field mb-2 h-10 w-full px-3 text-[13px]"
        />

        <div className="nx-scrollbar-y max-h-[52vh] overflow-y-auto pb-1">
          {list.length === 0 && (
            <div className="nx-empty">
              <p className="nx-empty-title">Nothing matches “{q}”.</p>
              <p className="nx-empty-body">Try a page name like history, themes or vpn.</p>
            </div>
          )}
          {list.map((tile, i) => (
            <button
              key={tile.host}
              onMouseEnter={() => setCursor(i)}
              onClick={() => {
                onNavigate(`nexus://${tile.host}`);
                onClose();
              }}
              aria-label={`${tile.label} - ${tile.hint}`}
              className="flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left transition-colors"
              style={{
                background:
                  i === cursor ? "rgb(var(--nx-accent) / 0.14)" : "transparent",
              }}
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md border border-accent/20 bg-accent/10 text-accent">
                {tile.icon}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium">
                  {tile.label}
                </span>
                <span className="block truncate text-[10.5px] text-fg-muted">
                  {tile.hint}
                </span>
              </span>
              <span className="hidden shrink-0 font-mono text-[9.5px] text-fg-muted sm:inline">
                nexus://{tile.host}
              </span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 border-t border-border/60 px-2 pt-2 text-[10px] text-fg-muted">
          <span className="flex items-center gap-1">
            <kbd className="nx-kbd">↑</kbd>
            <kbd className="nx-kbd">↓</kbd>
            browse
          </span>
          <span className="flex items-center gap-1">
            <kbd className="nx-kbd">↵</kbd>
            open
          </span>
          <span className="ml-auto flex items-center gap-1">
            <kbd className="nx-kbd">Esc</kbd>
            close
          </span>
        </div>
      </div>
    </div>
  );
}

/** Open the most-used pages without hunting through the launcher. */
export function QuickActions({ onNavigate }: { onNavigate: (url: string) => void }) {
  const quick = TILES.filter((t) =>
    ["history", "downloads", "bookmarks", "data"].includes(t.host),
  );
  return (
    <div className="flex flex-wrap gap-2">
      {quick.map((t) => (
        <button
          key={t.host}
          onClick={() => onNavigate(`nexus://${t.host}`)}
          className="nx-btn nx-btn-ghost nx-btn-sm"
        >
          <span className="text-accent">{t.icon}</span> {t.label}
        </button>
      ))}
    </div>
  );
}

export { TILES as LAUNCHER_TILES };

/** Used by the new tab to offer a one-click setup entry point. */
export function onboarded(): Promise<boolean> {
  return nexus.settings.get().then((s) => s.onboarded).catch(() => true);
}