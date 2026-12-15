// forms: a form builder inside Nexus.
//
// Build forms with a range of field types (text, paragraph, multiple choice,
// checkboxes, dropdown, date, email, number, rating, yes/no), fill them out,
// and review responses with CSV export. Everything is saved locally via
// `nexus.dashboard`. No network, no accounts.

import { useCallback, useEffect, useRef, useState } from "react";
import { nexus } from "../lib/api";

type Props = { docId?: string };

type FieldType = "text" | "paragraph" | "radio" | "checkbox" | "dropdown" | "date" | "email" | "number" | "rating" | "yesno";

type FormField = {
  id: string;
  label: string;
  type: FieldType;
  required: boolean;
  options: string[];
};

type FormSubmission = {
  id: string;
  createdAt: number;
  answers: Record<string, string>;
};

const FIELD_LABELS: Record<FieldType, string> = {
  text: "Short answer",
  paragraph: "Paragraph",
  radio: "Multiple choice",
  checkbox: "Checkboxes",
  dropdown: "Dropdown",
  date: "Date",
  email: "Email",
  number: "Number",
  rating: "Rating (1–5)",
  yesno: "Yes / No",
};

const FIELD_TYPES: FieldType[] = ["text", "paragraph", "radio", "checkbox", "dropdown", "date", "email", "number", "rating", "yesno"];

const newField = (type: FieldType): FormField => ({
  id: crypto.randomUUID(),
  label: FIELD_LABELS[type],
  type,
  required: false,
  options: type === "radio" || type === "checkbox" || type === "dropdown" ? ["Option 1", "Option 2", "Option 3"] : [],
});

const SAVE_DELAY = 900;

export function FormsPage({ docId }: Props) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [fields, setFields] = useState<FormField[]>([]);
  const [submissions, setSubmissions] = useState<FormSubmission[]>([]);
  const [mode, setMode] = useState<"build" | "fill" | "responses">("build");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  // Always-current snapshot for debounced writes.
  const latest = useRef({ title: "", description: "", fields: [] as FormField[], submissions: [] as FormSubmission[] });
  latest.current = { title, description, fields, submissions };

  const load = useCallback(async () => {
    if (!docId) return;
    try {
      const { document: d } = await nexus.dashboard.get({ id: docId });
      if (!d) { setNotFound(true); return; }
      setNotFound(false);
      setTitle(d.title);
      const content = d.content as { description?: string; fields?: FormField[]; submissions?: FormSubmission[] } | undefined;
      const loadedFields = Array.isArray(content?.fields) ? content.fields : [];
      setDescription(content?.description || "");
      setFields(loadedFields);
      setSubmissions(Array.isArray(content?.submissions) ? content.submissions : []);
      setAnswers(Object.fromEntries(loadedFields.map((f) => [f.id, ""])));
      setMode(loadedFields.length ? "fill" : "build");
      setDirty(false);
      setSaveError("");
    } catch {
      setSaveError("Could not open this form.");
    }
  }, [docId]);

  useEffect(() => { void load(); }, [load]);

  const save = useCallback(async () => {
    const value = {
      title: latest.current.title.trim() || "Untitled form",
      description: latest.current.description,
      fields: latest.current.fields,
      submissions: latest.current.submissions,
    };
    setSaving(true);
    setSaveError("");
    try {
      if (!docId) {
        const { document: created } = await nexus.dashboard.create({
          type: "form",
          title: value.title,
          content: { description: value.description, fields: value.fields, submissions: value.submissions },
        });
        if (created?.id) void nexus.tabs.navigate({ tabId: "", url: `nexus://form/${created.id}` });
      } else {
        await nexus.dashboard.update({
          id: docId,
          title: value.title,
          content: { description: value.description, fields: value.fields, submissions: value.submissions },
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
  }, [title, description, fields, submissions, dirty, save]);

  const commitFields = (next: FormField[]) => { setFields(next); setDirty(true); };

  const addField = (type: FieldType) => {
    const field = newField(type);
    commitFields([...fields, field]);
    setSelectedId(field.id);
    setAnswers((a) => ({ ...a, [field.id]: "" }));
  };

  const updateField = (id: string, patch: Partial<FormField>) => {
    commitFields(fields.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  };

  const deleteField = (id: string) => {
    commitFields(fields.filter((f) => f.id !== id));
    setAnswers((a) => { const rest = { ...a }; delete rest[id]; return rest; });
    if (selectedId === id) setSelectedId(null);
  };

  const duplicateField = (id: string) => {
    const index = fields.findIndex((f) => f.id === id);
    const source = fields[index];
    if (!source) return;
    const copy = { ...source, id: crypto.randomUUID(), label: `${source.label} (copy)`, options: [...source.options] };
    const next = [...fields.slice(0, index + 1), copy, ...fields.slice(index + 1)];
    commitFields(next);
    setSelectedId(copy.id);
    setAnswers((a) => ({ ...a, [copy.id]: "" }));
  };

  const moveField = (id: string, delta: number) => {
    const from = fields.findIndex((f) => f.id === id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= fields.length) return;
    const next = [...fields];
    [next[from], next[to]] = [next[to]!, next[from]!];
    commitFields(next);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const submission: FormSubmission = { id: crypto.randomUUID(), createdAt: Date.now(), answers: { ...answers } };
      const next = [...submissions, submission];
      setSubmissions(next);
      const value = { title: title.trim() || "Untitled form", description, fields, submissions: next };
      await nexus.dashboard.update({ id: docId!, title: value.title, content: { description: value.description, fields: value.fields, submissions: value.submissions } });
      setDirty(false);
      setAnswers(Object.fromEntries(fields.map((f) => [f.id, ""])));
      setSubmitted(true);
      setTimeout(() => setSubmitted(false), 2500);
    } catch {
      setSaveError("Could not record the response.");
    } finally {
      setSubmitting(false);
    }
  };

  const exportCsv = () => {
    const escape = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const header = ["Submitted at", ...fields.map((f) => f.label)].map(escape).join(",");
    const rows = submissions.map((s) =>
      [new Date(s.createdAt).toLocaleString(), ...fields.map((f) => s.answers[f.id] || "")].map(escape).join(","),
    );
    const blob = new Blob([[header, ...rows].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(title || "form").replace(/[^a-z0-9_-]/gi, "-").toLowerCase()}-responses.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderInput = (f: FormField) => {
    const value = answers[f.id] || "";
    const set = (v: string) => setAnswers((a) => ({ ...a, [f.id]: v }));
    switch (f.type) {
      case "paragraph":
        return <textarea value={value} onChange={(e) => set(e.target.value)} required={f.required} className="nx-field w-full h-24 px-3 py-2 text-[12px] resize-none" placeholder="Your answer…" />;
      case "radio":
        return <div className="space-y-1">{f.options.map((o) => <label key={o} className="flex items-center gap-2 text-[12px] cursor-pointer"><input type="radio" name={f.id} checked={value === o} onChange={() => set(o)} className="accent-accent" />{o}</label>)}</div>;
      case "checkbox":
        return <div className="space-y-1">{f.options.map((o) => {
          const selected = value.split(";; ").filter(Boolean);
          return <label key={o} className="flex items-center gap-2 text-[12px] cursor-pointer"><input type="checkbox" checked={selected.includes(o)} onChange={(e) => set(e.target.checked ? [...selected, o].join(";; ") : selected.filter((x) => x !== o).join(";; "))} className="accent-accent" />{o}</label>;
        })}</div>;
      case "dropdown":
        return <select value={value} onChange={(e) => set(e.target.value)} required={f.required} className="nx-field h-9 w-full px-3 text-[12px]"><option value="">Choose…</option>{f.options.map((o) => <option key={o} value={o}>{o}</option>)}</select>;
      case "date":
        return <input type="date" value={value} onChange={(e) => set(e.target.value)} required={f.required} className="nx-field h-9 w-full px-3 text-[12px]" />;
      case "email":
        return <input type="email" value={value} onChange={(e) => set(e.target.value)} required={f.required} className="nx-field h-9 w-full px-3 text-[12px]" placeholder="name@example.com" />;
      case "number":
        return <input type="number" value={value} onChange={(e) => set(e.target.value)} required={f.required} className="nx-field h-9 w-full px-3 text-[12px]" />;
      case "rating":
        return <div className="flex gap-1">{[1, 2, 3, 4, 5].map((n) => <button type="button" key={n} onClick={() => set(String(n))} className={`h-8 w-8 rounded border text-[13px] ${Number(value) >= n ? "border-accent bg-accent/20 text-accent" : "border-border text-fg-muted hover:border-accent/50"}`}>{n}</button>)}</div>;
      case "yesno":
        return <div className="flex gap-2">{["Yes", "No"].map((o) => <button type="button" key={o} onClick={() => set(o)} className={`nx-btn h-8 px-4 text-[12px] ${value === o ? "nx-btn-primary" : "nx-btn-secondary"}`}>{o}</button>)}</div>;
      default:
        return <input value={value} onChange={(e) => set(e.target.value)} required={f.required} className="nx-field h-9 w-full px-3 text-[12px]" placeholder="Your answer…" />;
    }
  };

  if (notFound) {
    return (
      <div className="flex flex-col h-full items-center justify-center gap-3 text-fg-muted">
        <p className="text-[15px]">This form no longer exists.</p>
        <button className="nx-btn nx-btn-secondary px-3 py-1.5 text-[12px]" onClick={() => void nexus.tabs.navigate({ tabId: "", url: "nexus://dashboard" })}>Back to Dashboard</button>
      </div>
    );
  }

  const selected = fields.find((f) => f.id === selectedId);

  return (
    <div className="flex flex-col h-full">
      <header className="nx-frame nx-wire-notch nx-wire-corners shrink-0 flex flex-col gap-2 border-b px-4 py-2.5">
        <div className="flex items-center gap-3">
          <input
            value={title}
            onChange={(e) => { setTitle(e.target.value); setDirty(true); }}
            placeholder="Untitled form"
            className="flex-1 bg-transparent text-[20px] font-black outline-none placeholder:text-fg-muted/50"
            aria-label="Form title"
          />
          <span className="text-[10px] text-fg-muted whitespace-nowrap">
            {saveError ? <span className="text-danger">{saveError}</span> : saving ? "Saving…" : dirty ? "Unsaved" : "Saved"}
          </span>
        </div>
        <div className="flex gap-1 border-t border-border/40 pt-2">
          {(["build", "fill", "responses"] as const).map((m) => (
            <button key={m} onClick={() => { setMode(m); setSubmitted(false); }} className={`nx-btn h-7 px-3 text-[11px] capitalize ${mode === m ? "nx-btn-primary" : "nx-btn-ghost"}`}>
              {m === "responses" ? `Responses (${submissions.length})` : m}
            </button>
          ))}
        </div>
      </header>

      {mode === "build" && (
        <div className="flex-1 overflow-hidden flex">
          {/* Field list / palette */}
          <aside className="shrink-0 w-60 border-r border-border bg-surface flex flex-col overflow-hidden">
            <div className="px-3 py-2 text-[10px] font-bold text-fg-muted uppercase tracking-wider">Questions ({fields.length})</div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
              {fields.map((f, i) => (
                <button
                  key={f.id}
                  onClick={() => setSelectedId(f.id)}
                  className={`group w-full text-left rounded border px-2.5 py-2 transition-colors ${selectedId === f.id ? "border-accent bg-accent/10" : "border-border/40 bg-bg hover:border-accent/50"}`}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-fg-muted">{i + 1}</span>
                    <span className="flex-1 truncate text-[12px] font-medium">{f.label}</span>
                    {f.required && <span className="text-danger text-[12px]">*</span>}
                  </div>
                  <span className="text-[9px] text-fg-muted ml-5">{FIELD_LABELS[f.type]}</span>
                </button>
              ))}
              {fields.length === 0 && <p className="text-[11px] text-fg-muted p-2">No questions yet. Add one below.</p>}
            </div>
            <div className="border-t border-border/40 p-2">
              <div className="text-[10px] font-bold text-fg-muted uppercase tracking-wider px-1 mb-1.5">Add question</div>
              <div className="grid grid-cols-2 gap-1 max-h-40 overflow-y-auto">
                {FIELD_TYPES.map((t) => (
                  <button key={t} onClick={() => addField(t)} className="nx-btn nx-btn-ghost px-2 py-1.5 text-[10px] text-left">{FIELD_LABELS[t]}</button>
                ))}
              </div>
            </div>
          </aside>

          {/* Field configuration */}
          <div className="flex-1 overflow-y-auto bg-bg p-6">
            <div className="max-w-2xl mx-auto space-y-4">
              <div>
                <label className="text-[10px] font-bold text-fg-muted uppercase tracking-wider">Form description</label>
                <textarea value={description} onChange={(e) => { setDescription(e.target.value); setDirty(true); }} placeholder="Add a short description…" className="nx-field mt-1 w-full h-16 px-3 py-2 text-[12px] resize-none" />
              </div>
              {!selected && (
                <div className="nx-empty rounded-lg border border-dashed border-border/60 py-16">
                  <p className="nx-empty-title">Select a question</p>
                  <p className="nx-empty-body">Choose a question on the left to edit it, or add a new one.</p>
                </div>
              )}
              {selected && (
                <div className="rounded-lg border border-border/60 bg-surface p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-accent uppercase tracking-wider">Edit question</span>
                    <div className="flex gap-1">
                      <button onClick={() => moveField(selected.id, -1)} className="nx-btn nx-btn-ghost h-7 px-2 text-[11px]">↑</button>
                      <button onClick={() => moveField(selected.id, 1)} className="nx-btn nx-btn-ghost h-7 px-2 text-[11px]">↓</button>
                      <button onClick={() => duplicateField(selected.id)} className="nx-btn nx-btn-ghost h-7 px-2 text-[11px]">Duplicate</button>
                      <button onClick={() => deleteField(selected.id)} className="nx-btn nx-btn-ghost h-7 px-2 text-[11px] text-danger">Delete</button>
                    </div>
                  </div>
                  <input value={selected.label} onChange={(e) => updateField(selected.id, { label: e.target.value })} placeholder="Question label" className="nx-field h-10 w-full px-3 text-[14px] font-medium" />
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[10px] font-bold text-fg-muted uppercase tracking-wider">Type</label>
                      <select value={selected.type} onChange={(e) => updateField(selected.id, { type: e.target.value as FieldType })} className="nx-field mt-1 h-9 w-full px-2 text-[12px]">
                        {FIELD_TYPES.map((t) => <option key={t} value={t}>{FIELD_LABELS[t]}</option>)}
                      </select>
                    </div>
                    <label className="flex items-end gap-2 pb-2 text-[12px] cursor-pointer">
                      <input type="checkbox" checked={selected.required} onChange={(e) => updateField(selected.id, { required: e.target.checked })} className="h-4 w-4 accent-accent" />
                      Required question
                    </label>
                  </div>
                  {(selected.type === "radio" || selected.type === "checkbox" || selected.type === "dropdown") && (
                    <div>
                      <label className="text-[10px] font-bold text-fg-muted uppercase tracking-wider">Options (one per line)</label>
                      <textarea
                        value={selected.options.join("\n")}
                        onChange={(e) => updateField(selected.id, { options: e.target.value.split("\n") })}
                        className="nx-field mt-1 w-full h-24 px-3 py-2 text-[12px] resize-none font-mono"
                      />
                    </div>
                  )}
                  <div className="border-t border-border/40 pt-3">
                    <label className="text-[10px] font-bold text-fg-muted uppercase tracking-wider">Preview</label>
                    <div className="mt-2">{renderInput(selected)}</div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {mode === "fill" && (
        <div className="flex-1 overflow-y-auto bg-bg p-6">
          <div className="max-w-2xl mx-auto">
            <div className="rounded-t-lg border border-b-0 border-border/60 bg-accent/10 px-6 py-5">
              <h1 className="text-[24px] font-black text-fg">{title || "Untitled form"}</h1>
              {description && <p className="text-[13px] text-fg-muted mt-1 whitespace-pre-wrap">{description}</p>}
            </div>
            <form onSubmit={handleSubmit} className="rounded-b-lg border border-border/60 bg-surface px-6 py-5 space-y-5">
              {submitted && <div className="rounded border border-accent/40 bg-accent/10 px-3 py-2 text-[12px] text-accent">✓ Response recorded. Thank you!</div>}
              {fields.length === 0 && <p className="text-[12px] text-fg-muted">This form has no questions yet. Switch to Build to add some.</p>}
              {fields.map((f, i) => (
                <div key={f.id} className="space-y-1.5">
                  <label className="flex items-center gap-2 text-[13px] font-medium">
                    <span className="text-fg-muted">{i + 1}.</span> {f.label}
                    {f.required && <span className="text-danger">*</span>}
                  </label>
                  {renderInput(f)}
                </div>
              ))}
              <button type="submit" disabled={submitting || fields.length === 0} className="nx-btn nx-btn-primary w-full py-2.5 text-[12px] disabled:opacity-50">
                {submitting ? "Submitting…" : "Submit"}
              </button>
            </form>
          </div>
        </div>
      )}

      {mode === "responses" && (
        <div className="flex-1 overflow-y-auto bg-bg p-6">
          <div className="max-w-3xl mx-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[15px] font-bold">{submissions.length} response{submissions.length !== 1 ? "s" : ""}</h2>
              <button onClick={exportCsv} disabled={submissions.length === 0} className="nx-btn nx-btn-secondary px-3 py-1.5 text-[11px] disabled:opacity-40">Export CSV</button>
            </div>
            {submissions.length === 0 ? (
              <div className="nx-empty rounded-lg border border-dashed border-border/60 py-20">
                <p className="nx-empty-title">No responses yet</p>
                <p className="nx-empty-body">Responses will appear here after someone fills out the form.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {[...submissions].reverse().map((s) => (
                  <div key={s.id} className="rounded-lg border border-border/60 bg-surface p-4">
                    <div className="text-[10px] text-fg-muted mb-3 border-b border-border/40 pb-2">{new Date(s.createdAt).toLocaleString()}</div>
                    <div className="space-y-2">
                      {fields.map((f) => (
                        <div key={f.id} className="flex gap-3 text-[12px]">
                          <span className="shrink-0 w-40 text-fg-muted">{f.label}</span>
                          <span className="flex-1 text-fg whitespace-pre-wrap">{(s.answers[f.id] || "—").replace(/;; /g, ", ")}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default FormsPage;
