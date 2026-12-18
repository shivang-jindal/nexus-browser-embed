import { useMemo, useState } from "react";
import {
  INTERNAL_PAGES,
  CHROMIUM_INTERNALS,
  type InternalPage,
  type InternalPageCategory,
} from "@nexus/shared/types/internal-pages";
import { nexus } from "../lib/api";
import { IconSearch } from "./icons";

/**
 * `nexus://urls` - the list of internal addresses.
 *
 * The equivalent of Chrome's `chrome://urls` and Edge's `edge://edge-urls`:
 * one page that says every address the browser understands.
 *
 * It is also the honest answer to the question Chromium's list raises. Most
 * of the pages Edge ships are Chromium's browser-process internals, and this
 * browser does not have a browser process - it runs on Electron, whose UI is
 * ordinary web pages. So those pages are listed, grouped by kind, with the
 * reason they are not here. The crash and hang pages are listed too, under
 * their own heading, because a list that quietly omits them would look like
 * an oversight rather than a decision.
 */

const CATEGORY_ORDER: InternalPageCategory[] = [
  "Browser",
  "Privacy and security",
  "Your data",
  "Personalisation",
  "Add-ons",
  "Developer",
  "Chromium internals",
];

export function UrlsPage() {
  const [query, setQuery] = useState("");
  const [showChromium, setShowChromium] = useState(false);

  /**
   * The filter.
   *
   * Matches the address, the name, the description and the keywords, so
   * "vault" finds the password manager and "gpu" finds the graphics page
   * without the person having to know what it is called.
   */
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return INTERNAL_PAGES;
    return INTERNAL_PAGES.filter((p) => {
      const haystack = [
        p.id,
        p.title,
        p.description,
        ...p.keywords,
        ...(p.aliases ?? []),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [query]);

  const grouped = useMemo(() => {
    const byCategory = new Map<InternalPageCategory, InternalPage[]>();
    for (const p of filtered) {
      const list = byCategory.get(p.category) ?? [];
      list.push(p);
      byCategory.set(p.category, list);
    }
    return CATEGORY_ORDER.filter((c) => byCategory.has(c)).map(
      (c) => [c, byCategory.get(c)!] as const,
    );
  }, [filtered]);

  const chromiumMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return CHROMIUM_INTERNALS;
    return CHROMIUM_INTERNALS.filter((g) => {
      const haystack = [g.kind, g.what, g.outcome, ...g.hosts]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [query]);

  const total = INTERNAL_PAGES.length;

  return (
    <div className="mx-auto w-full max-w-5xl px-8 py-8">
      <header className="mb-6">
        <h1 className="nx-gradient-text-3 text-[30px] font-black tracking-tight">
          Internal pages
        </h1>
        <p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-fg-muted">
          Every <code className="text-accent">nexus://</code> address this
          browser understands. Type in the address bar, or click one below.
          {" "}
          {total} pages in total.
        </p>
      </header>

      <label className="nx-field mb-6 flex h-10 items-center gap-2 px-3">
        <IconSearch className="h-4 w-4 shrink-0 text-fg-muted" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search the pages: settings, vault, gpu, history…"
          aria-label="Search internal pages"
          className="min-w-0 flex-1 bg-transparent text-[13px] outline-none"
        />
        {query && (
          <button
            onClick={() => setQuery("")}
            className="nx-btn nx-btn-ghost h-6 w-6"
            aria-label="Clear the search"
          >
            ✕
          </button>
        )}
      </label>

      {grouped.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-fg-muted">
          Nothing matches “{query}”.
        </p>
      ) : (
        grouped.map(([category, pages]) => (
          <section key={category} className="mb-7">
            <h2 className="mb-2.5 text-[10px] font-semibold uppercase tracking-[0.22em] text-accent">
              {category}
            </h2>
            <ul className="overflow-hidden rounded-lg border border-border">
              {pages.map((p) => (
                <PageRow key={p.id} page={p} />
              ))}
            </ul>
          </section>
        ))
      )}

      {/* ---- the Chromium list ---- */}
      <section className="mb-8">
        <button
          onClick={() => setShowChromium((v) => !v)}
          className="flex w-full items-center justify-between gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-left transition-colors hover:bg-surface-2"
          aria-expanded={showChromium}
        >
          <span className="min-w-0">
            <span className="block text-[13px] font-semibold">
              Chromium and Edge internal pages
            </span>
            <span className="mt-0.5 block text-[11.5px] text-fg-muted">
              What Edge lists, what became of each kind of page here, and why
              the crash and hang pages are not among them.
            </span>
          </span>
          <span className="shrink-0 text-fg-muted">{showChromium ? "▾" : "▸"}</span>
        </button>

        {showChromium && (
          <div className="mt-3 space-y-3">
            {chromiumMatches.map((group) => (
              <div
                key={group.kind}
                className="rounded-lg border border-border bg-surface/60 px-4 py-3"
              >
                <h3 className="text-[13px] font-semibold">{group.kind}</h3>
                <p className="mt-1 text-[12px] leading-relaxed text-fg-muted">
                  {group.what}
                </p>
                <p className="mt-2 text-[12px] leading-relaxed">{group.outcome}</p>
                <details className="mt-2.5">
                  <summary className="cursor-pointer text-[11.5px] text-accent">
                    {group.hosts.length} address
                    {group.hosts.length === 1 ? "" : "es"}
                  </summary>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {group.hosts.map((h) => (
                      <code
                        key={h}
                        className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10.5px] text-fg-muted"
                      >
                        {h}
                      </code>
                    ))}
                  </div>
                </details>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/** One row of the list. */
function PageRow({ page }: { page: InternalPage }) {
  const [copied, setCopied] = useState(false);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(`nexus://${page.id}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      /* the clipboard is not available; the address is visible anyway */
    }
  };

  return (
    <li className="group border-b border-border/50 last:border-b-0">
      <div className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-surface-2">
        <button
          onClick={() =>
            void nexus.tabs.navigate({
              tabId: "",
              url: `nexus://${page.id}`,
            })
          }
          className="min-w-0 flex-1 text-left"
        >
          <span className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <span className="text-[13.5px] font-semibold text-accent">
              nexus://{page.id}
            </span>
            <span className="text-[12.5px]">{page.title}</span>
            {page.aliases?.map((a) => (
              <span
                key={a}
                className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-fg-muted"
              >
                nexus://{a}
              </span>
            ))}
          </span>
          <span className="mt-1 block text-[12px] leading-relaxed text-fg-muted">
            {page.description}
          </span>
        </button>

        <button
          onClick={() => void copy()}
          className="nx-btn nx-btn-ghost mt-0.5 h-6 shrink-0 px-2 text-[11px] opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
          aria-label={`Copy nexus://${page.id}`}
          title="Copy the address"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </li>
  );
}
