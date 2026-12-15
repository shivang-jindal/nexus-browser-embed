// presentation: a slide deck editor inside Nexus.
//
// Build decks with multiple slides, reorder and duplicate them, add speaker
// notes, and present full-screen with keyboard navigation. Everything is
// stored locally via `nexus.dashboard`.

import { useCallback, useEffect, useRef, useState } from "react";
import { nexus } from "../lib/api";

type Props = { docId?: string };

type Slide = {
  id: string;
  title: string;
  body: string;
  notes?: string;
  layout?: "title" | "content" | "title-content";
};

const SAVE_DELAY = 900;

const emptySlide = (): Slide => ({
  id: crypto.randomUUID(),
  title: "New slide",
  body: "",
  notes: "",
  layout: "title-content",
});

export function PresentationPage({ docId }: Props) {
  const [title, setTitle] = useState("");
  const [slides, setSlides] = useState<Slide[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [presenting, setPresenting] = useState(false);
  const [showNotes, setShowNotes] = useState(false);

  // Latest-values refs so autosave never writes a stale snapshot. This was the
  // root cause of the "one operation behind" bug in the original version.
  const latest = useRef({ title: "", slides: [] as Slide[] });
  latest.current = { title, slides };

  const load = useCallback(async () => {
    if (!docId) return;
    try {
      const { document: d } = await nexus.dashboard.get({ id: docId });
      if (!d) { setNotFound(true); return; }
      setNotFound(false);
      setTitle(d.title);
      const content = d.content as { slides?: Slide[] } | undefined;
      const parsed = Array.isArray(content?.slides) && content.slides.length
        ? content.slides.map((s) => ({ ...emptySlide(), ...s }))
        : [emptySlide()];
      setSlides(parsed);
      setActiveIndex(0);
      setDirty(false);
      setSaveError("");
    } catch {
      setSaveError("Could not open this presentation.");
    }
  }, [docId]);

  useEffect(() => { void load(); }, [load]);

  const save = useCallback(async () => {
    const value = { title: latest.current.title.trim() || "Untitled presentation", slides: latest.current.slides };
    setSaving(true);
    setSaveError("");
    try {
      if (!docId) {
        const { document: created } = await nexus.dashboard.create({
          type: "presentation",
          title: value.title,
          content: { slides: value.slides },
        });
        if (created?.id) void nexus.tabs.navigate({ tabId: "", url: `nexus://presentation/${created.id}` });
      } else {
        await nexus.dashboard.update({
          id: docId,
          title: value.title,
          content: { slides: value.slides },
        });
      }
      setDirty(false);
    } catch {
      setSaveError("Save failed. Your changes are still in this tab.");
    } finally {
      setSaving(false);
    }
  }, [docId]);

  useEffect(() => {
    if (!dirty) return;
    const timer = setTimeout(() => void save(), SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [title, slides, dirty, save]);

  // Keyboard controls while presenting.
  useEffect(() => {
    if (!presenting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); setPresenting(false); }
      else if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") {
        e.preventDefault();
        setActiveIndex((i) => Math.min(slides.length - 1, i + 1));
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        setActiveIndex((i) => Math.max(0, i - 1));
      } else if (e.key.toLowerCase() === "n") {
        e.preventDefault();
        setShowNotes((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [presenting, slides.length]);

  const commit = (next: Slide[], nextIndex = activeIndex) => {
    setSlides(next);
    setActiveIndex(nextIndex);
    setDirty(true);
  };

  const addSlide = () => commit([...slides, emptySlide()], slides.length);

  const deleteSlide = (index: number) => {
    if (slides.length <= 1) return;
    const next = slides.filter((_, i) => i !== index);
    commit(next, Math.min(activeIndex, next.length - 1));
  };

  const duplicateSlide = (index: number) => {
    const source = slides[index];
    if (!source) return;
    const copy = { ...source, id: crypto.randomUUID(), title: `${source.title} (copy)` };
    const next = [...slides.slice(0, index + 1), copy, ...slides.slice(index + 1)];
    commit(next, index + 1);
  };

  const moveSlide = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= slides.length) return;
    const next = [...slides];
    [next[index], next[target]] = [next[target]!, next[index]!];
    commit(next, target);
  };

  const updateActive = (patch: Partial<Slide>) => {
    const active = slides[activeIndex];
    if (!active) return;
    const next = [...slides];
    next[activeIndex] = { ...active, ...patch };
    commit(next);
  };

  const activeSlide = slides[activeIndex];
  const layout = activeSlide?.layout || "title-content";

  if (notFound) {
    return (
      <div className="flex flex-col h-full items-center justify-center gap-3 text-fg-muted">
        <p className="text-[15px]">This presentation no longer exists.</p>
        <button className="nx-btn nx-btn-secondary px-3 py-1.5 text-[12px]" onClick={() => void nexus.tabs.navigate({ tabId: "", url: "nexus://dashboard" })}>
          Back to Dashboard
        </button>
      </div>
    );
  }

  if (presenting) {
    const current = slides[activeIndex];
    const currentLayout = current?.layout || "title-content";
    return (
      <div className="fixed inset-0 z-[99999] bg-[#060608] flex flex-col" onClick={() => setPresenting(false)}>
        <header className="shrink-0 border-b border-border/40 px-6 py-3 flex items-center justify-between">
          <span className="text-[11px] font-bold tracking-wider text-fg-muted uppercase">
            Presenting · {title || "Untitled"} · {activeIndex + 1}/{slides.length}
          </span>
          <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
            <button onClick={() => setShowNotes((v) => !v)} className={`nx-btn nx-btn-ghost px-3 py-1.5 text-[11px] ${showNotes ? "text-accent" : ""}`} title="Toggle speaker notes (N)">
              Notes
            </button>
            <button onClick={() => setPresenting(false)} className="nx-btn nx-btn-ghost px-3 py-1.5 text-[12px]">Exit (Esc)</button>
          </div>
        </header>
        <div className="flex-1 flex flex-col items-center justify-center p-10" onClick={(e) => e.stopPropagation()}>
          <div className="w-full max-w-5xl">
            {currentLayout !== "content" && (
              <h1 className="text-[clamp(32px,5vw,64px)] font-black text-fg mb-8 leading-tight">
                {current?.title || "Untitled slide"}
              </h1>
            )}
            {currentLayout !== "title" && (
              <div className="whitespace-pre-wrap text-[clamp(18px,2vw,28px)] text-fg-muted leading-relaxed">
                {current?.body || ""}
              </div>
            )}
            {showNotes && current?.notes && (
              <div className="mt-10 border-t border-border/40 pt-4 text-[14px] text-fg-muted italic">
                <span className="font-bold not-italic text-accent text-[11px] uppercase tracking-wider">Speaker notes · </span>
                {current.notes}
              </div>
            )}
          </div>
        </div>
        <footer className="shrink-0 border-t border-border/40 px-6 py-3 flex items-center justify-between text-[11px]" onClick={(e) => e.stopPropagation()}>
          <button onClick={() => setActiveIndex((i) => Math.max(0, i - 1))} disabled={activeIndex === 0} className="nx-btn nx-btn-ghost px-3 py-1 text-[11px] disabled:opacity-40">← Prev</button>
          <span className="text-fg-muted">← → or Space to navigate · N for notes · Esc to exit</span>
          <button onClick={() => setActiveIndex((i) => Math.min(slides.length - 1, i + 1))} disabled={activeIndex === slides.length - 1} className="nx-btn nx-btn-ghost px-3 py-1 text-[11px] disabled:opacity-40">Next →</button>
        </footer>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      <header className="nx-frame nx-wire-notch nx-wire-corners shrink-0 p-3 flex items-center gap-3 border-b">
        <input
          value={title}
          onChange={(e) => { setTitle(e.target.value); setDirty(true); }}
          placeholder="Untitled presentation"
          className="flex-1 bg-transparent text-[20px] font-black outline-none placeholder:text-fg-muted/50"
          aria-label="Presentation title"
        />
        <span className="text-[10px] text-fg-muted whitespace-nowrap">
          {saveError ? <span className="text-danger">{saveError}</span> : saving ? "Saving…" : dirty ? "Unsaved" : "Saved"}
        </span>
        <button onClick={addSlide} className="nx-btn nx-btn-primary px-3 py-1.5 text-[12px]">+ Slide</button>
        <button onClick={() => { setActiveIndex(0); setPresenting(true); }} disabled={slides.length === 0} className="nx-btn nx-btn-ghost px-3 py-1.5 text-[12px] disabled:opacity-40">▶ Present</button>
      </header>

      <div className="flex-1 overflow-hidden flex">
        {/* Slide sidebar */}
        <aside className="shrink-0 w-60 border-r border-border bg-surface flex flex-col">
          <div className="px-3 py-2 text-[10px] font-bold text-fg-muted uppercase tracking-wider">
            Slides ({slides.length})
          </div>
          <div className="flex-1 overflow-y-auto">
            {slides.map((s, i) => (
              <div
                key={s.id}
                role="button"
                tabIndex={0}
                onClick={() => setActiveIndex(i)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setActiveIndex(i); }}
                className={`group flex items-center gap-2 px-3 py-2.5 text-left transition-colors cursor-pointer ${
                  i === activeIndex ? "bg-accent text-bg" : "hover:bg-surface-2 text-fg"
                }`}
              >
                <span className={`text-[10px] w-4 ${i === activeIndex ? "text-bg/70" : "text-accent/60"}`}>{i + 1}</span>
                <span className="flex-1 truncate text-[12px]">{s.title || "Untitled slide"}</span>
                <div className={`flex gap-0.5 ${i === activeIndex ? "" : "opacity-0 group-hover:opacity-100"}`}>
                  <button onClick={(e) => { e.stopPropagation(); moveSlide(i, -1); }} disabled={i === 0} className="nx-btn nx-btn-ghost h-5 w-5 text-[10px] disabled:opacity-30" title="Move up">↑</button>
                  <button onClick={(e) => { e.stopPropagation(); moveSlide(i, 1); }} disabled={i === slides.length - 1} className="nx-btn nx-btn-ghost h-5 w-5 text-[10px] disabled:opacity-30" title="Move down">↓</button>
                  <button onClick={(e) => { e.stopPropagation(); deleteSlide(i); }} disabled={slides.length <= 1} className="nx-btn nx-btn-ghost h-5 w-5 text-[10px] disabled:opacity-30" title="Delete slide">×</button>
                </div>
              </div>
            ))}
          </div>
          <div className="border-t border-border/40 p-3">
            <button onClick={addSlide} className="nx-btn nx-btn-ghost w-full px-2 py-1.5 text-[11px]">+ Add slide</button>
          </div>
        </aside>

        {/* Slide editor */}
        <div className="flex-1 overflow-hidden flex flex-col border-l border-border/40 bg-bg">
          <div className="shrink-0 border-b border-border/40 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex-1 min-w-[200px]">
              <input
                value={activeSlide?.title || ""}
                onChange={(e) => updateActive({ title: e.target.value })}
                placeholder="Slide title"
                className="bg-transparent text-[18px] font-bold outline-none w-full"
                aria-label="Slide title"
              />
              <span className="text-[10px] text-fg-muted">Slide {activeIndex + 1} of {slides.length}</span>
            </div>
            <div className="flex items-center gap-1">
              <span className="text-[10px] text-fg-muted mr-1">Layout</span>
              <select
                value={layout}
                onChange={(e) => updateActive({ layout: e.target.value as Slide["layout"] })}
                className="nx-field h-7 px-2 text-[11px]"
                aria-label="Slide layout"
              >
                <option value="title-content">Title + content</option>
                <option value="title">Title only</option>
                <option value="content">Content only</option>
              </select>
              <button onClick={() => duplicateSlide(activeIndex)} disabled={!activeSlide} className="nx-btn nx-btn-ghost h-7 px-2 text-[11px]">Duplicate</button>
              <button onClick={() => deleteSlide(activeIndex)} disabled={slides.length <= 1} className="nx-btn nx-btn-ghost h-7 px-2 text-[11px] text-danger/70 disabled:opacity-30">Delete</button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-6 flex flex-col gap-4">
            {layout !== "content" && (
              <input
                value={activeSlide?.title || ""}
                onChange={(e) => updateActive({ title: e.target.value })}
                placeholder="Slide title…"
                className="w-full bg-transparent text-[32px] font-black outline-none placeholder:text-fg-muted/40"
                aria-label="Slide title large"
              />
            )}
            {layout !== "title" && (
              <textarea
                value={activeSlide?.body || ""}
                onChange={(e) => updateActive({ body: e.target.value })}
                placeholder="Slide content…"
                className="w-full flex-1 min-h-[180px] bg-transparent text-[16px] leading-relaxed outline-none resize-none placeholder:text-fg-muted/40"
                aria-label="Slide body"
                spellCheck
              />
            )}
            <div className="border-t border-border/40 pt-3 shrink-0">
              <label className="text-[10px] font-bold text-fg-muted uppercase tracking-wider">Speaker notes <span className="font-normal normal-case">(only you see these when presenting)</span></label>
              <textarea
                value={activeSlide?.notes || ""}
                onChange={(e) => updateActive({ notes: e.target.value })}
                placeholder="Add speaker notes for this slide…"
                className="nx-field mt-2 w-full h-20 px-3 py-2 text-[12px] resize-none"
                aria-label="Speaker notes"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default PresentationPage;
