import { useEffect, useMemo, useRef, useState } from "react";
import { nexus } from "../lib/api";
import { IconClose, IconEnter, IconSearch } from "./icons";

export type Command = {
  id: string;
  title: string;
  hint?: string;
  section: string;
  run: () => void;
};

/**
 * "Command Deck" - Nexus's launcher. Ctrl+K / Cmd+K.
 *
 * Every command is registered here rather than in the native menu so the same
 * catalogue drives both the palette and the keyboard shortcuts.
 */
export function CommandDeck({
  open,
  onClose,
  commands,
}: {
  open: boolean;
  onClose: () => void;
  commands: Command[];
}) {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setCursor(0);
      // Focus after paint so the caret lands in the field.
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const results = useMemo(() => {
    /*
      Skip the work entirely while the deck is closed.

      The command list is rebuilt on every render of the chrome (which happens
      on every tab update), so the identity of this array changes constantly.
      Filtering it on each of those renders was pure waste - sixty string
      searches per tab update, for a panel nobody was looking at.
    */
    if (!open) return [];

    const q = query.trim().toLowerCase();
    const matches = q
      ? commands.filter(
          (c) =>
            c.title.toLowerCase().includes(q) ||
            (c.hint ?? "").toLowerCase().includes(q) ||
            c.section.toLowerCase().includes(q),
        )
      : commands;

    /*
      Group by section.

      The catalogue is ordered by feature, not by section, so rendering it in
      its raw order printed the same "Tabs" and "View" headers over and over
      down the list. Grouping keeps every header once and puts related
      commands together; the map preserves the order each section first
      appeared in, so the list still reads the way the catalogue was written.
    */
    const groups = new Map<string, Command[]>();
    for (const c of matches) {
      const list = groups.get(c.section);
      if (list) list.push(c);
      else groups.set(c.section, [c]);
    }
    const grouped: Command[] = [];
    for (const list of groups.values()) grouped.push(...list);
    return grouped.slice(0, 40);
  }, [commands, query, open]);

  useEffect(() => {
    setCursor(0);
  }, [query]);

  if (!open) return null;

  const commit = (c: Command | undefined): void => {
    if (!c) return;
    onClose();
    c.run();
  };

  let lastSection = "";

  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center bg-black/50 pt-[14vh] backdrop-blur-sm"
      onMouseDown={onClose}
    >
      <div
        className="nx-panel w-[min(640px,92vw)] overflow-hidden shadow-lg"
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Command Deck"
        aria-modal="true"
      >
        <div className="flex items-center gap-3 border-b border-border px-4">
          <IconSearch className="h-4 w-4 shrink-0 text-accent" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setCursor((c) => (results.length ? (c + 1) % results.length : 0));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setCursor((c) => (results.length ? (c - 1 + results.length) % results.length : 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                commit(results[cursor]);
              } else if (e.key === "Escape") {
                onClose();
              }
            }}
            placeholder="Search commands, tabs and pages…"
            className="h-12 flex-1 bg-transparent text-sm outline-none"
            aria-label="Command search"
          />
          <kbd className="nx-kbd">Esc</kbd>
        </div>

        <div className="nx-scrollbar-y max-h-[52vh] overflow-y-auto py-1">
          {results.length === 0 && (
            <div className="nx-empty">
              <IconSearch className="mb-1 h-5 w-5 text-fg-muted" />
              <p className="nx-empty-title">No matching commands</p>
              <p className="nx-empty-body">Try a different word, or close the deck and keep browsing.</p>
            </div>
          )}

          {results.map((c, i) => {
            const showSection = c.section !== lastSection;
            lastSection = c.section;
            return (
              <div key={c.id}>
                {showSection && (
                  <p className="sticky top-0 z-10 bg-surface px-4 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-widest text-fg-muted">
                    {c.section}
                  </p>
                )}
                <button
                  onMouseEnter={() => setCursor(i)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    commit(c);
                  }}
                  className="flex w-full items-center gap-3 px-4 py-2 text-left"
                  aria-current={i === cursor ? "true" : undefined}
                  style={{
                    background:
                      i === cursor ? "rgb(var(--nx-accent) / 0.12)" : "transparent",
                  }}
                >
                  <span className="min-w-0 flex-1 truncate text-[13px]">{c.title}</span>
                  {c.hint && (
                    <span className="shrink-0 text-[11px] text-fg-muted">{c.hint}</span>
                  )}
                </button>
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-4 border-t border-border px-4 py-2 text-[10.5px] text-fg-muted">
          <span className="flex items-center gap-1.5">
            <kbd className="nx-kbd">↑</kbd>
            <kbd className="nx-kbd">↓</kbd>
            navigate
          </span>
          <span className="flex items-center gap-1.5">
            <IconEnter className="h-3 w-3" />
            run
          </span>
          <span className="ml-auto flex items-center gap-1.5">
            <kbd className="nx-kbd">Esc</kbd>
            close
          </span>
        </div>
      </div>
    </div>
  );
}

/** Grid Search - find a term across every open tab. */
export function GridSearchPanel({
  initialQuery,
  onPick,
  onClose,
}: {
  initialQuery?: string;
  onPick: (tabId: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState(initialQuery ?? "");
  const [rows, setRows] = useState<
    Array<{ tabId: string; title: string; url: string; matches: number; excerpt: string }>
  >([]);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!query.trim()) {
      setRows([]);
      return;
    }
    let alive = true;
    setBusy(true);
    void nexus.search
      .acrossTabs({ query, limit: 20 })
      .then((r) => {
        if (alive) setRows(r);
      })
      .catch(() => {
        if (alive) setRows([]);
      })
      .finally(() => {
        if (alive) setBusy(false);
      });
    return () => {
      alive = false;
    };
  }, [query]);

  return (
    <div className="nx-panel fixed right-4 top-[104px] z-[90] w-[440px] overflow-hidden shadow-lg">
      <div className="flex items-center gap-2.5 border-b border-border px-3">
        <IconSearch className="h-4 w-4 shrink-0 text-accent" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            if (e.key === "Enter" && rows[0]) {
              onPick(rows[0].tabId);
              onClose();
            }
          }}
          placeholder="Find in all open tabs"
          aria-label="Grid Search"
          className="h-10 flex-1 bg-transparent text-[13px] outline-none"
        />
        <button onClick={onClose} className="nx-btn nx-btn-ghost nx-icon-btn h-6 w-6" aria-label="Close Grid Search">
          <IconClose className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex items-center justify-between px-4 py-1.5">
        <span className="text-[10px] font-semibold uppercase tracking-widest text-accent">
          Grid Search
        </span>
        <span className="flex items-center gap-1.5 text-[11px] text-fg-muted">
          {busy && <span className="nx-spinner nx-spinner-sm" />}
          {busy ? "searching…" : `${rows.length} tab${rows.length === 1 ? "" : "s"}`}
        </span>
      </div>

      <div className="nx-scrollbar-y max-h-[58vh] overflow-y-auto">
        {!busy && query.trim() && rows.length === 0 && (
          <div className="nx-empty">
            <p className="nx-empty-title">No matches in open tabs</p>
            <p className="nx-empty-body">Every open tab was searched. Try a shorter word.</p>
          </div>
        )}
        {rows.map((r) => (
          <button
            key={r.tabId}
            onMouseDown={(e) => {
              e.preventDefault();
              onPick(r.tabId);
              onClose();
            }}
            className="block w-full border-b border-border/50 px-4 py-2 text-left transition-colors hover:bg-surface-2"
          >
            <span className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate text-[13px]">{r.title}</span>
              <span className="shrink-0 rounded bg-accent/15 px-1.5 text-[10px] font-semibold text-accent">
                {r.matches}
              </span>
            </span>
            {r.excerpt && (
              <span className="mt-0.5 block truncate text-[11px] text-fg-muted">
                {r.excerpt}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
