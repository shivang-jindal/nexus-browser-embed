// dashboard: the dashboard home inside Nexus.
//
// Lists every document (docs, presentations, forms) with search, type
// filters, quick-create buttons and delete. All data stays local in the
// dashboard database - no network, no accounts.

import { useCallback, useEffect, useState } from "react";
import { nexus } from "../lib/api";
import type { DashboardDocument } from "@nexus/shared/types/nexus-api";

type DocType = "doc" | "presentation" | "form";

const TYPE_LABEL: Record<DocType, string> = {
  doc: "Document",
  presentation: "Presentation",
  form: "Form",
};

const TYPE_DEFAULT_TITLE: Record<DocType, string> = {
  doc: "Untitled document",
  presentation: "Untitled presentation",
  form: "Untitled form",
};

const TYPE_ICON: Record<DocType, string> = {
  doc: "▤",
  presentation: "▦",
  form: "☷",
};

export function DashboardPage() {
  const [docs, setDocs] = useState<DashboardDocument[]>([]);
  const [counts, setCounts] = useState<Record<DocType, number>>({ doc: 0, presentation: 0, form: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<DocType | "all">("all");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [listResult, countResult] = await Promise.all([
        nexus.dashboard.list(),
        nexus.dashboard.counts(),
      ]);
      setDocs(Array.isArray(listResult.documents) ? listResult.documents : []);
      // dashboard:counts returns { doc, presentation, form } directly.
      setCounts({
        doc: Number(countResult.doc) || 0,
        presentation: Number(countResult.presentation) || 0,
        form: Number(countResult.form) || 0,
      });
      setError("");
    } catch {
      setError("Could not load the dashboard. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const createDoc = async (type: DocType) => {
    try {
      const { document: created } = await nexus.dashboard.create({
        type,
        title: TYPE_DEFAULT_TITLE[type],
        content: type === "presentation" ? { slides: [] } : type === "form" ? { description: "", fields: [], submissions: [] } : { body: "" },
      });
      if (created?.id) {
        void nexus.tabs.navigate({ tabId: "", url: `nexus://${type}/${created.id}` });
      }
    } catch {
      setError(`Could not create a new ${TYPE_LABEL[type].toLowerCase()}.`);
    }
  };

  const removeDoc = async (id: string) => {
    try {
      await nexus.dashboard.delete({ id });
      setConfirmDelete(null);
      await load();
    } catch {
      setError("Could not delete this document.");
    }
  };

  const openDoc = (d: DashboardDocument) => {
    void nexus.tabs.navigate({ tabId: "", url: `nexus://${d.type}/${d.id}` });
  };

  const [filtered, setFiltered] = useState<DashboardDocument[]>([]);

  // Use the typed per-type channel when a filter is active, so the main
  // process does the filtering instead of the renderer duplicating it.
  useEffect(() => {
    const q = query.trim().toLowerCase();
    const byTitle = (d: DashboardDocument) => !q || d.title.toLowerCase().includes(q);
    if (filter === "all") {
      setFiltered(docs.filter(byTitle));
      return;
    }
    let cancelled = false;
    void nexus.dashboard.listByType({ type: filter }).then((r) => {
      if (!cancelled) setFiltered((r.documents || []).filter(byTitle));
    }).catch(() => {
      if (!cancelled) setFiltered([]);
    });
    return () => { cancelled = true; };
  }, [docs, filter, query]);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-fg-muted">
        <span className="nx-spinner" /> Loading dashboard…
      </div>
    );
  }

  const total = counts.doc + counts.presentation + counts.form;

  return (
    <div className="flex flex-col h-full overflow-y-auto">
      <div className="nx-frame nx-wire-notch nx-wire-corners shrink-0 p-5 border-b">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[24px] font-black">Dashboard</h1>
            <p className="text-[12px] text-fg-muted mt-0.5">Your documents, presentations and forms — stored locally on this machine.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => void createDoc("doc")} className="nx-btn nx-btn-primary px-3 py-2 text-[12px]">+ Document</button>
            <button onClick={() => void createDoc("presentation")} className="nx-btn nx-btn-secondary px-3 py-2 text-[12px]">+ Presentation</button>
            <button onClick={() => void createDoc("form")} className="nx-btn nx-btn-secondary px-3 py-2 text-[12px]">+ Form</button>
          </div>
        </div>
        {error && <div className="mt-3 rounded border border-danger/40 bg-danger/10 px-3 py-2 text-[12px] text-danger">{error}</div>}
        <div className="mt-3 flex flex-wrap gap-2 border-t border-border/40 pt-3">
          {([
            ["documents", "All documents"],
            ["presentations", "Presentations"],
            ["forms", "Forms"],
            ["recent", "Recent"],
            ["templates", "Templates"],
          ] as const).map(([url, label]) => (
            <button
              key={url}
              onClick={() => void nexus.tabs.navigate({ tabId: "", url: `nexus://${url}` })}
              className="nx-btn nx-btn-ghost px-3 py-1.5 text-[11px]"
            >
              {label} →
            </button>
          ))}
        </div>
      </div>

      <div className="p-5 space-y-5">
        {/* Count cards - click to filter */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {(["all", "doc", "presentation", "form"] as const).map((key) => {
            const n = key === "all" ? total : counts[key];
            const active = filter === key;
            return (
              <button
                key={key}
                onClick={() => setFilter(key)}
                className={`nx-frame nx-wire-corners p-4 text-left transition-colors ${active ? "border-accent/60 bg-accent/5" : "hover:bg-surface/60"}`}
              >
                <div className="text-[10px] font-bold text-fg-muted uppercase tracking-wider">
                  {key === "all" ? "All items" : TYPE_LABEL[key]}
                </div>
                <div className={`text-[28px] font-black mt-1 ${active ? "text-accent" : "text-fg"}`}>{n}</div>
              </button>
            );
          })}
        </div>

        {/* Search */}
        <div className="flex items-center gap-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search documents…"
            className="nx-field h-10 flex-1 px-3 text-[13px]"
            aria-label="Search documents"
          />
          {(query || filter !== "all") && (
            <button onClick={() => { setQuery(""); setFilter("all"); }} className="nx-btn nx-btn-ghost px-3 py-2 text-[11px]">Clear</button>
          )}
        </div>

        {/* Document list */}
        <div>
          <h2 className="text-[11px] font-bold text-fg-muted uppercase tracking-wider mb-2">
            {filter === "all" ? "All documents" : TYPE_LABEL[filter]} ({filtered.length})
          </h2>
          {filtered.length === 0 ? (
            <div className="nx-empty rounded-lg border border-dashed border-border/60 py-16">
              <p className="nx-empty-title">{query ? "No matches" : "Nothing here yet"}</p>
              <p className="nx-empty-body">{query ? "Try a different search term." : "Create a document, presentation or form to get started."}</p>
            </div>
          ) : (
            <div className="space-y-2">
              {filtered.map((d) => (
                <div key={d.id} className={`nx-frame nx-panel p-3 flex items-center gap-3 ${confirmDelete === d.id ? "border-danger/50" : ""}`}>
                  <button onClick={() => openDoc(d)} className="flex items-center gap-3 flex-1 min-w-0 text-left">
                    <span className="grid place-items-center h-9 w-9 shrink-0 rounded bg-accent/10 text-accent text-[18px]">{TYPE_ICON[d.type as DocType] || "▤"}</span>
                    <span className="flex-1 min-w-0">
                      <span className="block truncate text-[13px] font-semibold text-fg">{d.title}</span>
                      <span className="block text-[10px] text-fg-muted">{TYPE_LABEL[d.type as DocType] || d.type} · updated {new Date(d.updatedAt).toLocaleString()}</span>
                    </span>
                  </button>
                  {confirmDelete === d.id ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <button onClick={() => void removeDoc(d.id)} className="nx-btn nx-btn-danger px-2 py-1 text-[11px]">Confirm</button>
                      <button onClick={() => setConfirmDelete(null)} className="nx-btn nx-btn-ghost px-2 py-1 text-[11px]">Cancel</button>
                    </div>
                  ) : (
                    <button onClick={() => setConfirmDelete(d.id)} className="nx-btn nx-btn-ghost px-2 py-1 text-[11px] shrink-0" title="Delete">Delete</button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default DashboardPage;
