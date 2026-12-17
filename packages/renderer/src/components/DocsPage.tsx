// docs: a document editor inside Nexus.
//
// A markdown-flavoured plain-text editor with a formatting toolbar, word
// count, local autosave and export. Everything is stored in the local
// dashboard database via `nexus.dashboard` - no network, no accounts.

import { useCallback, useEffect, useRef, useState } from "react";
import { nexus } from "../lib/api";
import type { DashboardDocument } from "@nexus/shared/types/nexus-api";

type Props = { docId?: string };

const SAVE_DELAY = 1000;

export function DocsPage({ docId }: Props) {
  const [doc, setDoc] = useState<DashboardDocument | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [notFound, setNotFound] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  // Always-sFresh snapshot so the debounced save cannot capture stale state.
  const latest = useRef({ title: "", body: "" });
  latest.current = { title, body };

  const load = useCallback(async () => {
    if (!docId) {
      setNotFound(false);
      return;
    }
    try {
      const { document: d } = await nexus.dashboard.get({ id: docId });
      if (!d) {
        setNotFound(true);
        return;
      }
      setNotFound(false);
      setDoc(d);
      setTitle(d.title);
      // `content` is a free-form JSON column, so the shape is checked rather
      // than asserted - an old or hand-edited document must not crash the page.
      const content = d.content as { body?: unknown } | null | undefined;
      setBody(typeof content?.body === "string" ? content.body : "");
      setDirty(false);
      setSaveError("");
    } catch {
      setSaveError("Could not open this document.");
    }
  }, [docId]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = useCallback(async () => {
    const value = { title: latest.current.title.trim() || "Untitled document", body: latest.current.body };
    setSaving(true);
    setSaveError("");
    try {
      if (!docId) {
        const { document: created } = await nexus.dashboard.create({
          type: "doc",
          title: value.title,
          content: { body: value.body },
        });
        setDoc(created);
        // Replace the empty address with the real document URL so a reload
        // reopens the same document instead of creating a duplicate.
        if (created?.id) {
          void nexus.tabs.navigate({ tabId: "", url: `nexus://doc/${created.id}` });
        }
      } else {
        const { document: updated } = await nexus.dashboard.update({
          id: docId,
          title: value.title,
          content: { body: value.body },
        });
        if (updated) setDoc(updated);
      }
      setDirty(false);
    } catch {
      setSaveError("Save failed. Your changes are still in this tab.");
    } finally {
      setSaving(false);
    }
  }, [docId]);

  // Proper debounce: depends on the *content*, so every keystroke clears and
  // re-arms the timer. The old version only watched `dirty` and saved stale
  // text captured on the first keystroke.
  useEffect(() => {
    if (!dirty) return;
    const timer = setTimeout(() => void save(), SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [title, body, dirty, save]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "s") {
      e.preventDefault();
      void save();
    }
    // Tab inserts two spaces instead of moving focus out of the editor.
    if (e.key === "Tab") {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const next = body.slice(0, start) + "  " + body.slice(el.selectionEnd);
      setBody(next);
      setDirty(true);
      requestAnimationFrame(() => el.setSelectionRange(start + 2, start + 2));
    }
  };

  /** Wrap the current selection with markdown markers, preserving selection. */
  const wrap = (before: string, after = before) => {
    const el = bodyRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = body.slice(start, end) || "text";
    const next = body.slice(0, start) + before + selected + after + body.slice(end);
    setBody(next);
    setDirty(true);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + before.length, start + before.length + selected.length);
    });
  };

  /** Prefix every selected line with a marker (headings, list items, quotes). */
  const prefixLines = (prefix: string) => {
    const el = bodyRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const lineStart = body.lastIndexOf("\n", start - 1) + 1;
    let lineEnd = body.indexOf("\n", end);
    if (lineEnd === -1) lineEnd = body.length;
    const block = body.slice(lineStart, lineEnd);
    const transformed = block
      .split("\n")
      .map((line) => prefix + line)
      .join("\n");
    const next = body.slice(0, lineStart) + transformed + body.slice(lineEnd);
    setBody(next);
    setDirty(true);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(lineStart, lineStart + transformed.length);
    });
  };

  const exportDoc = () => {
    const blob = new Blob([`# ${title}\n\n${body}`], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(title || "document").replace(/[^a-z0-9_-]/gi, "-").toLowerCase()}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const words = body.trim() ? body.trim().split(/\s+/).length : 0;
  const chars = body.length;
  const minutes = Math.max(1, Math.ceil(words / 200));

  if (notFound) {
    return (
      <div className="flex flex-col h-full items-center justify-center gap-3 text-fg-muted">
        <p className="text-[15px]">This document no longer exists.</p>
        <button className="nx-btn nx-btn-secondary px-3 py-1.5 text-[12px]" onClick={() => void nexus.tabs.navigate({ tabId: "", url: "nexus://dashboard" })}>
          Back to Dashboard
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      <header className="nx-frame nx-wire-notch nx-wire-corners shrink-0 flex flex-col gap-2 border-b px-4 py-2.5">
        <div className="flex items-center gap-3">
          <input
            autoFocus
            value={title}
            onChange={(e) => { setTitle(e.target.value); setDirty(true); }}
            placeholder="Untitled document"
            className="flex-1 bg-transparent text-[20px] font-black outline-none placeholder:text-fg-muted/50"
            aria-label="Document title"
          />
          <span className="text-[10px] text-fg-muted whitespace-nowrap">
            {doc ? `Updated ${new Date(doc.updatedAt).toLocaleTimeString()}` : "New document"}
          </span>
          <button onClick={exportDoc} className="nx-btn nx-btn-ghost px-2.5 py-1.5 text-[11px]" title="Export as Markdown">
            Export
          </button>
          <button
            onClick={() => void save()}
            disabled={!dirty || saving}
            className="nx-btn nx-btn-primary px-3 py-1.5 text-[12px] disabled:opacity-50"
          >
            {saving ? "Saving…" : dirty ? "Save" : "Saved"}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1 border-t border-border/40 pt-2">
          <button className="nx-btn nx-btn-ghost h-7 px-2 text-[12px] font-bold" title="Bold (Ctrl+B)" onClick={() => wrap("**")}>B</button>
          <button className="nx-btn nx-btn-ghost h-7 px-2 text-[12px] italic" title="Italic (Ctrl+I)" onClick={() => wrap("*")}>I</button>
          <button className="nx-btn nx-btn-ghost h-7 px-2 text-[12px] underline" title="Underline" onClick={() => wrap("<u>", "</u>")}>U</button>
          <button className="nx-btn nx-btn-ghost h-7 px-2 text-[12px] line-through" title="Strikethrough" onClick={() => wrap("~~")}>S</button>
          <button className="nx-btn nx-btn-ghost h-7 px-2 text-[11px] font-mono" title="Inline code" onClick={() => wrap("`")}>&lt;/&gt;</button>
          <span className="mx-1 h-4 w-px bg-border/60" />
          <button className="nx-btn nx-btn-ghost h-7 px-2 text-[11px]" title="Heading 1" onClick={() => prefixLines("# ")}>H1</button>
          <button className="nx-btn nx-btn-ghost h-7 px-2 text-[11px]" title="Heading 2" onClick={() => prefixLines("## ")}>H2</button>
          <button className="nx-btn nx-btn-ghost h-7 px-2 text-[11px]" title="Heading 3" onClick={() => prefixLines("### ")}>H3</button>
          <span className="mx-1 h-4 w-px bg-border/60" />
          <button className="nx-btn nx-btn-ghost h-7 px-2 text-[11px]" title="Bullet list" onClick={() => prefixLines("- ")}>• List</button>
          <button className="nx-btn nx-btn-ghost h-7 px-2 text-[11px]" title="Numbered list" onClick={() => prefixLines("1. ")}>1. List</button>
          <button className="nx-btn nx-btn-ghost h-7 px-2 text-[11px]" title="Quote" onClick={() => prefixLines("> ")}>❝ Quote</button>
          <button className="nx-btn nx-btn-ghost h-7 px-2 text-[11px]" title="Code block" onClick={() => wrap("```\n", "\n```")}>{ } Code</button>
        </div>
      </header>

      <div className="flex-1 overflow-hidden flex justify-center">
        <textarea
          ref={bodyRef}
          value={body}
          onChange={(e) => { setBody(e.target.value); setDirty(true); }}
          onKeyDown={handleKeyDown}
          placeholder="Start writing…  (Markdown formatting is supported)"
          className="flex-1 max-w-4xl bg-transparent text-[15px] leading-7 p-8 outline-none resize-none font-mono"
          aria-label="Document body"
          spellCheck
        />
      </div>

      <footer className="nx-glass shrink-0 border-t border-border/40 px-4 py-1.5 flex items-center justify-between text-[10px] text-fg-muted">
        <span className={saveError ? "text-danger" : dirty ? "text-warning" : "text-fg-muted"}>
          {saveError || (saving ? "Saving…" : dirty ? "Unsaved changes" : "All changes saved locally")}
        </span>
        <span className="flex gap-4">
          <span>{words} words</span>
          <span>{chars} characters</span>
          <span>{minutes} min read</span>
        </span>
      </footer>
    </div>
  );
}

export default DocsPage;
