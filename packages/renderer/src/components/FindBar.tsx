import { useEffect, useRef, useState } from "react";
import { nexus } from "../lib/api";
import { IconChevronDown, IconChevronUp, IconClose } from "./icons";

/** Find-in-page bar. Ctrl+F. */
export function FindBar({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [matches, setMatches] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
      setMatches(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    } else {
      void nexus.tabs.findStop();
    }
  }, [open]);

  useEffect(() => {
    if (!open || !query) {
      setMatches(0);
      return;
    }
    let alive = true;
    const t = setTimeout(() => {
      void nexus.tabs
        .find({ query })
        .then((r) => {
          if (!alive) return;
          setActive(r.active);
          setMatches(r.matches);
        })
        .catch(() => {});
    }, 140);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [query, open]);

  const step = (forward: boolean, findNext: boolean): void => {
    if (!query) return;
    void nexus.tabs
      .find({ query, forward, findNext })
      .then((r) => {
        setActive(r.active);
        setMatches(r.matches);
      })
      .catch(() => {});
  };

  if (!open) return null;

  return (
    <div className="absolute right-3 top-[100px] z-[80] w-[360px]">
      <div className="nx-panel flex items-center gap-1 p-1.5 shadow-lg" role="search" aria-label="Find in page">
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              step(!e.shiftKey, true);
            } else if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            }
          }}
          placeholder="Find in page"
          aria-label="Find in page"
          className="h-8 min-w-0 flex-1 bg-transparent px-2 text-[13px] outline-none"
        />
        <span
          className={`shrink-0 rounded px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums ${
            matches === 0 && query
              ? "bg-danger/12 text-danger"
              : "text-fg-muted"
          }`}
          aria-live="polite"
        >
          {matches === 0 ? (query ? "No matches" : "0/0") : `${active}/${matches}`}
        </span>
        <button
          onClick={() => step(false, true)}
          className="nx-btn nx-btn-ghost nx-icon-btn h-7 w-7"
          aria-label="Previous match"
          disabled={!query}
        >
          <IconChevronUp />
        </button>
        <button
          onClick={() => step(true, true)}
          className="nx-btn nx-btn-ghost nx-icon-btn h-7 w-7"
          aria-label="Next match"
          disabled={!query}
        >
          <IconChevronDown />
        </button>
        <button
          onClick={onClose}
          className="nx-btn nx-btn-ghost nx-icon-btn h-7 w-7"
          aria-label="Close find bar"
        >
          <IconClose />
        </button>
      </div>
    </div>
  );
}