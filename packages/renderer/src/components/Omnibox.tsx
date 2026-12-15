import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SearchResult } from "@nexus/shared/types/browser";
import { INTERNAL_PAGES } from "@nexus/shared/types/internal-pages";
import { nexus, prettyUrl, hostOf, hostIcon } from "../lib/api";
import {
  IconBack,
  IconDiamond,
  IconForward,
  IconKey,
  IconLock,
  IconReload,
  IconWarning,
} from "./icons";

type Props = {
  activeTabId: string | null;
  activeUrl: string;
  activeTitle: string;
  onNavigate: (url: string) => void;
};

const KIND_LABEL: Record<SearchResult["kind"], string> = {
  history: "History",
  bookmark: "Bookmark",
  engine: "Search",
  suggestion: "Go to",
  internal: "Nexus page",
};

export function Omnibox({ activeTabId, activeUrl, activeTitle, onNavigate }: Props) {
  const [value, setValue] = useState(activeUrl);
  const [focused, setFocused] = useState(false);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  /**
   * The saved username for the current site, if the vault holds one.
   *
   * This is the key icon Chrome shows in the address bar. Only the USERNAME
   * crosses into the renderer - the lookup deliberately does not return the
   * password, because the fill happens inside the main process and the secret
   * has no reason to be here.
   */
  const [savedUser, setSavedUser] = useState<string | null>(null);
  /** The per-site permissions panel. */
  const [siteOpen, setSiteOpen] = useState(false);
  const [site, setSite] = useState<{
    origin: string;
    isDefault: boolean;
    allowScripts: boolean;
    allowMedia: boolean;
    allowNotifications: boolean;
    blocked: boolean;
  } | null>(null);
  /**
   * The zoom in force for this site, and whether it asked for the desktop
   * layout.
   *
   * Both are per HOST and remembered, so a site you always want bigger stays
   * bigger when you come back to it.
   */
  const [display, setDisplay] = useState<{
    host: string;
    zoom: number;
    desktop: boolean;
  } | null>(null);

  // Track the active tab's URL unless the user is mid-edit.
  useEffect(() => {
    if (!focused) setValue(activeUrl);
  }, [activeUrl, focused]);

  // Look up whether the vault holds a credential for this site.
  useEffect(() => {
    if (!activeUrl || activeUrl.startsWith("nexus://")) {
      setSavedUser(null);
      return;
    }
    let cancelled = false;
    void nexus.vault
      .forOrigin({ origin: activeUrl })
      .then((r) => {
        if (!cancelled) setSavedUser(r?.username ?? null);
      })
      .catch(() => {
        // A locked or disabled vault simply means no key icon.
        if (!cancelled) setSavedUser(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeUrl]);

  // The origin whose permissions the panel shows.
  const siteOrigin = useMemo(() => {
    if (!activeUrl || activeUrl.startsWith("nexus://")) return null;
    try {
      return new URL(activeUrl).hostname;
    } catch {
      return null;
    }
  }, [activeUrl]);

  /** Is the current page one of the browser's own? */
  const isInternal = activeUrl.startsWith("nexus://");

  useEffect(() => {
    if (!siteOpen || !siteOrigin) {
      setSite(null);
      return;
    }
    let cancelled = false;
    void nexus.security
      .site({ origin: siteOrigin })
      .then((s) => {
        if (!cancelled) setSite(s);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [siteOpen, siteOrigin]);

  /*
    The site's display preferences.

    Read from the TAB rather than from the host, because the zoom can have
    been changed by the keyboard since the page loaded, and the badge has to
    show what is in force now rather than what was stored when the page
    arrived.
  */
  useEffect(() => {
    if (!siteOrigin || !activeTabId) {
      setDisplay(null);
      return;
    }
    let cancelled = false;
    void nexus.zoom
      .forTab({ tabId: activeTabId })
      .then((d) => {
        if (!cancelled) setDisplay({ host: d.host, zoom: d.zoom, desktop: d.desktop });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [siteOrigin, activeTabId, activeUrl]);

  /** Change the zoom for this site, and tell the page. */
  const setZoom = async (zoom: number): Promise<void> => {
    if (!siteOrigin) return;
    if (activeTabId) {
      // Going through the tab applies it to the live page as well as
      // remembering it for the site.
      const next = await nexus.zoom.set({ tabId: activeTabId, zoom });
      setDisplay({ host: next.host, zoom: next.zoom, desktop: next.desktop });
      return;
    }
    const next = await nexus.site.setZoom({ host: siteOrigin, zoom });
    setDisplay({ host: next.origin, zoom: next.zoom, desktop: next.desktop });
  };

  /** Ask the site for the desktop layout, or give it its own back. */
  const setDesktop = async (desktop: boolean): Promise<void> => {
    if (!siteOrigin) return;
    const next = await nexus.site.setDesktop({ host: siteOrigin, desktop });
    setDisplay({ host: next.origin, zoom: next.zoom, desktop: next.desktop });
  };

  /**
   * Flip one permission for this site.
   *
   * The local state is updated from the result rather than optimistically, so
   * the panel never shows a setting that was refused.
   */
  const setSitePermission = async (
    patch: Partial<{
      allowScripts: boolean;
      allowMedia: boolean;
      allowNotifications: boolean;
      blocked: boolean;
    }>,
  ): Promise<void> => {
    if (!siteOrigin) return;
    await nexus.security.setSite({ origin: siteOrigin, ...patch });
    const next = await nexus.security.site({ origin: siteOrigin }).catch(() => null);
    setSite(next);
  };

  /**
   * The internal pages matching what has been typed.
   *
   * Only offered once the `nexus:` prefix is there, so that typing an
   * ordinary word never fills the dropdown with the browser's own pages.
   */
  const internalMatches = useMemo<SearchResult[]>(() => {
    const text = value.trim().toLowerCase();
    if (!text.startsWith("nexus:")) return [];

    const q = text.slice("nexus://".length);
    const matches = INTERNAL_PAGES.filter((p) => {
      if (!q) return true;
      return (
        p.id.startsWith(q) ||
        p.title.toLowerCase().includes(q) ||
        p.keywords.some((k) => k.includes(q))
      );
    }).slice(0, 8);

    return matches.map((p) => ({
      title: p.title,
      url: `nexus://${p.id}`,
      description: p.description,
      favicon: null,
      kind: "internal" as const,
    }));
  }, [value]);
  useEffect(() => {
    if (!focused || !value.trim()) {
      setResults([]);
      return;
    }
    // Internal `nexus://` addresses are navigation targets, not search queries.
    // Sending them to the search service surfaces a misleading "Search for
    // nexus://..." engine result (a Google search) instead of the internal page.
    if (value.trim().startsWith("nexus://")) {
      setResults(internalMatches);
      setCursor(0);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      void nexus.search
        .query({ query: value, limit: 8 })
        .then((r) => {
          if (cancelled) return;
          /*
            The internal pages come first.

            Typing "nexus://" should show the pages that exist, not a web
            search for the literal text - the same thing Chrome does when
            you start typing "chrome://".
          */
          setResults([...internalMatches, ...r]);
          setCursor(0);
        })
        .catch(() => setResults([]));
    }, 110);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [value, focused, internalMatches]);


  const commit = useCallback(
    (raw: string) => {
      const text = raw.trim();
      if (!text) return;
      setFocused(false);
      inputRef.current?.blur();
      onNavigate(text);
    },
    [onNavigate],
  );

  const go = useCallback(
    (item: SearchResult) => {
      setFocused(false);
      setResults([]);
      inputRef.current?.blur();
      onNavigate(item.url);
    },
    [onNavigate],
  );

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setCursor((c) => Math.min(c + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setCursor((c) => Math.max(c - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const picked = results[cursor];
      if (picked) go(picked);
      else commit(value);
    } else if (e.key === "Escape") {
      if (results.length) setResults([]);
      else {
        setValue(activeUrl);
        setFocused(false);
        inputRef.current?.blur();
      }
    }
  };

  const secure = useMemo(() => {
    if (!activeUrl || activeUrl.startsWith("nexus://")) return false;
    return activeUrl.startsWith("https://");
  }, [activeUrl]);

  const showPanel = focused && value.trim().length > 0 && results.length > 0;

  return (
    <div className="relative flex min-w-0 flex-1 items-center gap-2">
      {/* flex-1 here too: this wrapper is a flex item of the root, and a
          content-sized width leaves the field's own flex-1 nothing to fill -
          which collapsed the omnibox to its text width. */}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <div className="flex shrink-0 items-center gap-0.5" role="group" aria-label="Page navigation">
          <button
            onClick={() => activeTabId && void nexus.tabs.goBack({ tabId: activeTabId })}
            className="nx-btn nx-btn-ghost nx-icon-btn h-8 w-8"
            aria-label="Back"
            disabled={!activeTabId}
          >
            <IconBack />
          </button>
          <button
            onClick={() => activeTabId && void nexus.tabs.goForward({ tabId: activeTabId })}
            className="nx-btn nx-btn-ghost nx-icon-btn h-8 w-8"
            aria-label="Forward"
            disabled={!activeTabId}
          >
            <IconForward />
          </button>
          <button
            onClick={() => activeTabId && void nexus.tabs.reload({ tabId: activeTabId })}
            className="nx-btn nx-btn-ghost nx-icon-btn h-8 w-8"
            aria-label="Reload"
            disabled={!activeTabId}
          >
            <IconReload />
          </button>
        </div>

        <div className="relative min-w-0 max-w-[880px] flex-1">
          <div className="nx-field flex h-9 items-center gap-2 pl-2.5 pr-2">
            {/*
              The site control.

              Clicking it opens a panel of the permissions for THIS site -
              camera and microphone, notifications, scripts, and a block
              toggle. It is the same control every browser has, and it is
              genuinely useful: a site asking for the camera should not
              require a trip to a settings page to refuse.
            */}
            <button
              onClick={() => setSiteOpen((v) => !v)}
              className="nx-btn nx-btn-ghost nx-icon-btn h-6 w-6 shrink-0 rounded-full"
              style={{
                color: isInternal
                  ? "rgb(var(--nx-fg-muted))"
                  : secure
                    ? "rgb(var(--nx-accent))"
                    : "rgb(var(--nx-warning))",
              }}
              title={
                isInternal
                  ? "Nexus internal page"
                  : secure
                    ? "Connection is secure — click for site permissions"
                    : "This connection is not secure — click for site permissions"
              }
              aria-label="Site permissions"
              aria-expanded={siteOpen}
            >
              {isInternal ? (
                <IconDiamond className="h-3.5 w-3.5" />
              ) : secure ? (
                <IconLock className="h-3.5 w-3.5" />
              ) : (
                <IconWarning className="h-3.5 w-3.5" />
              )}
            </button>
            {savedUser && (
              <span
                className="grid shrink-0 place-items-center text-accent"
                title={`A saved credential for ${savedUser} is in the Nexus vault`}
                aria-label={`A saved credential for ${savedUser} is in the Nexus vault`}
              >
                <IconKey className="h-3.5 w-3.5" />
              </span>
            )}

            {/*
              The zoom badge.

              Chrome shows a magnifier with the current zoom whenever it is
              not 100%, and that is worth having: a page that looks wrong is
              usually a page that is zoomed, and without the badge there is
              no way to tell.
            */}
            {display && display.zoom !== 1 && (
              <button
                onClick={() => void setZoom(1)}
                className="shrink-0 rounded px-1 text-[11px] text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg"
                title={`This site is zoomed to ${Math.round(display.zoom * 100)}% - click to reset`}
                aria-label={`Zoom ${Math.round(display.zoom * 100)} percent, click to reset`}
              >
                {Math.round(display.zoom * 100)}%
              </button>
            )}
            <input
              ref={inputRef}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onFocus={(e) => {
                setFocused(true);
                e.target.select();
              }}
              onBlur={() => setTimeout(() => setFocused(false), 120)}
              onKeyDown={onKeyDown}
              spellCheck={false}
              placeholder="Search or enter address"
              aria-label="Address and search bar"
              className="min-w-0 flex-1 bg-transparent text-[13px] outline-none"
            />
            {!focused && activeTitle && (
              <span className="max-w-[16rem] shrink-0 truncate text-[11px] text-fg-muted">
                {activeTitle}
              </span>
            )}
          </div>

          {/*
            The site permissions panel.

            It sits above the search results rather than competing with them:
            the search dropdown is for typing, this one is for the page you are
            already on.
          */}
          {siteOpen && isInternal && (
            <div className="nx-panel absolute left-0 top-11 z-50 w-[300px] overflow-hidden shadow-lg">
              <div className="border-b border-border px-3 py-2">
                <p className="truncate text-[11.5px] font-semibold">Nexus internal page</p>
                <p className="text-[10px] text-fg-muted">
                  Internal pages belong to the browser, so there are no site
                  permissions to manage.
                </p>
              </div>
            </div>
          )}

          {siteOpen && !isInternal && site && (
            <div className="nx-panel absolute left-0 top-11 z-50 w-[300px] overflow-hidden shadow-lg">
              <div className="border-b border-border px-3 py-2">
                <p className="truncate text-[11.5px] font-semibold">{site.origin}</p>
                <p className="text-[10px] text-fg-muted">
                  {site.isDefault
                    ? "Default permissions — nothing has been changed for this site."
                    : "Changed for this site."}
                </p>
              </div>

              <SiteToggle
                label="Camera and microphone"
                hint="Allow this site to use your camera and mic"
                value={site.allowMedia}
                onChange={(v) => void setSitePermission({ allowMedia: v })}
              />
              <SiteToggle
                label="Notifications"
                hint="Allow this site to show notifications"
                value={site.allowNotifications}
                onChange={(v) => void setSitePermission({ allowNotifications: v })}
              />
              <SiteToggle
                label="JavaScript"
                hint="Run this site's scripts. Turning this off breaks most pages."
                value={site.allowScripts}
                onChange={(v) => void setSitePermission({ allowScripts: v })}
              />

              {/*
                The zoom, for this site.

                It is remembered per host, so a site you always want bigger
                stays bigger when you come back to it - which is the whole
                difference between a zoom and a temporary adjustment.
              */}
              <div className="flex items-center justify-between gap-3 border-b border-border/50 px-3 py-2">
                <span className="min-w-0">
                  <span className="block text-[11.5px]">Zoom</span>
                  <span className="block text-[10px] text-fg-muted">
                    Remembered for this site.
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <button
                    onClick={() => void setZoom(0.75)}
                    className="nx-btn nx-btn-ghost h-6 w-6 px-0 text-[12px]"
                    aria-label="Zoom out"
                    title="Zoom out"
                  >
                    −
                  </button>
                  <button
                    onClick={() => void setZoom(1)}
                    className="nx-btn nx-btn-ghost h-6 min-w-[46px] px-1 text-[11px] tabular-nums"
                    aria-label="Reset the zoom to 100%"
                    title="Reset to 100%"
                  >
                    {Math.round((display?.zoom ?? 1) * 100)}%
                  </button>
                  <button
                    onClick={() => void setZoom(1.25)}
                    className="nx-btn nx-btn-ghost h-6 w-6 px-0 text-[12px]"
                    aria-label="Zoom in"
                    title="Zoom in"
                  >
                    +
                  </button>
                </span>
              </div>

              {/*
                The desktop layout.

                Some sites serve a phone layout to a narrow window and never
                offer the desktop one. Asking for it is the difference
                between a site you can use and a site you cannot.
              */}
              <SiteToggle
                label="Request desktop site"
                hint="Ask this site for its desktop layout, and remember the answer."
                value={display?.desktop ?? false}
                onChange={(v) => void setDesktop(v)}
              />

              <div className="border-t border-border p-2">
                <button
                  onClick={() => void setSitePermission({ blocked: !site.blocked })}
                  className="nx-btn w-full px-3 py-1.5 text-[11.5px]"
                  style={{
                    background: site.blocked
                      ? "rgb(var(--nx-danger) / 0.14)"
                      : "transparent",
                    border: `1px solid ${
                      site.blocked
                        ? "rgb(var(--nx-danger) / 0.45)"
                        : "rgb(var(--nx-border))"
                    }`,
                    color: site.blocked
                      ? "rgb(var(--nx-danger))"
                      : "rgb(var(--nx-fg-muted))",
                  }}
                >
                  {site.blocked ? "Blocked — click to allow" : "Block this site"}
                </button>
              </div>
            </div>
          )}

          {showPanel && (
            <div className="nx-panel absolute left-0 right-0 top-11 z-50 overflow-hidden py-1 shadow-lg">
              {results.map((r, i) => (
                <button
                  key={`${r.kind}-${r.url}-${i}`}
                  onMouseEnter={() => setCursor(i)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    go(r);
                  }}
                  data-active={i === cursor}
                  className={`flex w-full items-center gap-3 px-3 py-2 text-left transition-colors ${
                    i === cursor ? "bg-surface-2" : ""
                  }`}
                >
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded bg-surface-2 text-[10px] font-bold text-accent">
                    {hostIcon(r.url)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] text-fg">{r.title}</span>
                    <span className="block truncate text-[11px] text-fg-muted">
                      {r.url}
                    </span>
                  </span>
                  <span className="shrink-0 rounded border border-border px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-fg-muted">
                    {KIND_LABEL[r.kind]}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export { hostOf, prettyUrl };

/** One row of the site permissions panel. */
function SiteToggle({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 border-b border-border/50 px-3 py-2 transition-colors hover:bg-surface-2">
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[rgb(var(--nx-accent))]"
        aria-label={label}
      />
      <span className="min-w-0">
        <span className="block text-[11.5px]">{label}</span>
        <span className="block text-[10px] leading-snug text-fg-muted">{hint}</span>
      </span>
    </label>
  );
}
