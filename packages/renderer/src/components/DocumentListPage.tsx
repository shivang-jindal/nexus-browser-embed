// Document list views for the dashboard sub-pages.
//
// One component powers nexus://documents, nexus://presentations, nexus://forms
// and nexus://recent. It reuses the existing typed dashboard IPC channels, so
// no new backend surface is needed. Everything stays local.

import { useCallback, useEffect, useState } from "react";
import { nexus } from "../lib/api";
import type { DashboardDocument } from "@nexus/shared/types/nexus-api";

type DocType = "doc" | "presentation" | "form";
type Kind = "documents" | "presentations" | "forms" | "recent";

type Props = { kind: Kind };

type Config = {
  type: DocType | null;
  title: string;
  description: string;
  newTitle: string;
  icon: string;
  defaultContent: Record<string, unknown>;
};

const CONFIG: Record<Kind, Config> = {
  documents: {
    type: "doc",
    title: "Documents",
    description: "Your notes and writing, stored locally.",
    newTitle: "Untitled document",
    icon: "▤",
    defaultContent: { body: "" },
  },
  presentations: {
    type: "presentation",
    title: "Presentations",
    description: "Your slide decks, ready to edit or present.",
    newTitle: "Untitled presentation",
    icon: "▦",
    defaultContent: { slides: [] },
  },
  forms: {
    type: "form",
    title: "Forms",
    description: "Your forms and their responses.",
    newTitle: "Untitled form",
    icon: "☷",
    defaultContent: { description: "", fields: [], submissions: [] },
  },
  recent: {
    type: null,
    title: "Recent documents",
    description: "Everything you edited lately, across all types.",
    newTitle: "Untitled document",
    icon: "◷",
    defaultContent: { body: "" },
  },
};

const TYPE_LABEL: Record<DocType, string> = {
  doc: "Document",
  presentation: "Presentation",
  form: "Form",
};

const TYPE_ICON: Record<DocType, string> = {
  doc: "▤",
  presentation: "▦",
  form: "☷",
};

type Sort = "updated" | "created" | "title";

export function DocumentListPage({ kind }: Props) {
  const config = CONFIG[kind] ?? CONFIG.documents;
  const [docs, setDocs] = useState<DashboardDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("updated");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = config.type
        ? await nexus.dashboard.listByType({ type: config.type })
        : await nexus.dashboard.list();
      setDocs(Array.isArray(result.documents) ? result.documents : []);
      setError("");
    } catch {
      setError("Could not load documents. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }, [config.type]);

  useEffect(() => { void load(); }, [load]);

  const create = async () => {
    const type = config.type || "doc";
    try {
      const { document: created } = await nexus.dashboard.create({
        type,
        title: config.newTitle,
        content: config.defaultContent,
      });
      if (created?.id) {
        void nexus.tabs.navigate({ tabId: "", url: `nexus://${type}/${created.id}` });
      }
    } catch {
      setError(`Could not create a new ${TYPE_LABEL[type].toLowerCase()}.`);
    }
  };

  const open = (d: DashboardDocument) => {
    void nexus.tabs.navigate({ tabId: "", url: `nexus://${d.type}/${d.id}` });
  };

  const remove = async (id: string) => {
    try {
      await nexus.dashboard.delete({ id });
      setConfirmDelete(null);
      await load();
    } catch {
      setError("Could not delete this document.");
    }
  };

  const visible = docs
    .filter((d) => !query.trim() || d.title.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => {
      if (sort === "title") return a.title.localeCompare(b.title);
      if (sort === "created") return b.createdAt - a.createdAt;
      return b.updatedAt - a.updatedAt;
    });

  return (
    <div className="flex flex-col h-full overflow-y-auto">
      <div className="nx-frame nx-wire-notch nx-wire-corners shrink-0 p-5 border-b">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[24px] font-black">{config.title}</h1>
            <p className="text-[12px] text-fg-muted mt-0.5">{config.description}</p>
          </div>
          <button onClick={() => void create()} className="nx-btn nx-btn-primary px-3 py-2 text-[12px]">
            + New {config.type ? TYPE_LABEL[config.type] : "document"}
          </button>
        </div>
        {error && <div className="mt-3 rounded border border-danger/40 bg-danger/10 px-3 py-2 text-[12px] text-danger">{error}</div>}
      </div>

      <div className="p-5 space-y-4">
        <div className="flex flex-wrap gap-2 items-center">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search…"
            className="nx-field h-10 flex-1 min-w-[200px] px-3 text-[13px]"
            aria-label="Search"
          />
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            className="nx-field h-10 w-40 px-3 text-[12px]"
            aria-label="Sort order"
          >
            <option value="updated">Recently updated</option>
            <option value="created">Date created</option>
            <option value="title">Title A–Z</option>
          </select>
        </div>

        <div className="text-[11px] font-bold text-fg-muted uppercase tracking-wider">
          {visible.length} item{visible.length !== 1 ? "s" : ""}
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-fg-muted">
            <span className="nx-spinner" /> Loading…
          </div>
        ) : visible.length === 0 ? (
          <div className="nx-empty rounded-lg border border-dashed border-border/60 py-16">
            <p className="nx-empty-title">{query ? "No matches" : `No ${config.title.toLowerCase()} yet`}</p>
            <p className="nx-empty-body">{query ? "Try a different search term." : "Create one with the button above to get started."}</p>
          </div>
        ) : (
          <div className="space-y-2">
            {visible.map((d) => (
              <div key={d.id} className={`nx-frame nx-panel p-3 flex items-center gap-3 ${confirmDelete === d.id ? "border-danger/50" : ""}`}>
                <button onClick={() => open(d)} className="flex items-center gap-3 flex-1 min-w-0 text-left">
                  <span className="grid place-items-center h-9 w-9 shrink-0 rounded bg-accent/10 text-accent text-[18px]">
                    {kind === "recent" ? TYPE_ICON[d.type as DocType] || "▤" : config.icon}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block truncate text-[13px] font-semibold text-fg">{d.title}</span>
                    <span className="block text-[10px] text-fg-muted">
                      {kind === "recent" ? `${TYPE_LABEL[d.type as DocType] || d.type} · ` : ""}
                      updated {new Date(d.updatedAt).toLocaleString()}
                    </span>
                  </span>
                </button>
                {confirmDelete === d.id ? (
                  <div className="flex items-center gap-1 shrink-0">
                    <button onClick={() => void remove(d.id)} className="nx-btn nx-btn-danger px-2 py-1 text-[11px]">Confirm</button>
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
  );
}

export default DocumentListPage;
