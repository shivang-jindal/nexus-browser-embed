// Templates: starter documents, slide decks and forms.
//
// Clicking a template creates a real, editable document in the local dashboard
// and opens it. No new IPC is needed - this uses dashboard:create.

import { useState } from "react";
import { nexus } from "../lib/api";

type DocType = "doc" | "presentation" | "form";

type Template = {
  id: string;
  type: DocType;
  title: string;
  description: string;
  icon: string;
  content: Record<string, unknown>;
};

const TEMPLATES: Template[] = [
  // ---- Documents ----
  {
    id: "blank-doc",
    type: "doc",
    title: "Blank document",
    description: "A clean page to start writing.",
    icon: "▤",
    content: { body: "" },
  },
  {
    id: "meeting-notes",
    type: "doc",
    title: "Meeting notes",
    description: "Agenda, discussion points and action items.",
    icon: "◉",
    content: {
      body:
        "# Meeting notes\n\n## Attendees\n- \n\n## Agenda\n1. \n\n## Discussion\n\n\n## Action items\n- [ ] \n\n## Next meeting\n",
    },
  },
  {
    id: "project-brief",
    type: "doc",
    title: "Project brief",
    description: "Scope, goals, deliverables and timeline.",
    icon: "◆",
    content: {
      body:
        "# Project brief\n\n## Goal\n\n\n## Scope\n\n\n## Deliverables\n- \n\n## Timeline\n- \n\n## Notes\n",
    },
  },
  {
    id: "journal",
    type: "doc",
    title: "Daily journal",
    description: "A simple dated entry with prompts.",
    icon: "◷",
    content: {
      body: `# ${new Date().toLocaleDateString()}\n\n## Today I did\n- \n\n## What I learned\n\n\n## Tomorrow\n- `,
    },
  },
  // ---- Presentations ----
  {
    id: "blank-deck",
    type: "presentation",
    title: "Blank presentation",
    description: "One empty slide to build on.",
    icon: "▦",
    content: { slides: [{ id: "title", title: "Title", body: "Subtitle", notes: "", layout: "title-content" }] },
  },
  {
    id: "pitch-deck",
    type: "presentation",
    title: "Project pitch",
    description: "Problem, solution, plan and ask.",
    icon: "➤",
    content: {
      slides: [
        { id: "s1", title: "Project name", body: "A one-line description", notes: "Introduce yourself.", layout: "title-content" },
        { id: "s2", title: "The problem", body: "What needs solving", notes: "", layout: "title-content" },
        { id: "s3", title: "Our solution", body: "How we solve it", notes: "", layout: "title-content" },
        { id: "s4", title: "The plan", body: "Milestones and timeline", notes: "", layout: "title-content" },
        { id: "s5", title: "Thank you", body: "Questions?", notes: "", layout: "title" },
      ],
    },
  },
  {
    id: "review-deck",
    type: "presentation",
    title: "Quarterly review",
    description: "Wins, metrics and next steps.",
    icon: "▥",
    content: {
      slides: [
        { id: "s1", title: "Q Review", body: "Team · Date", notes: "", layout: "title-content" },
        { id: "s2", title: "Wins", body: "What went well", notes: "", layout: "title-content" },
        { id: "s3", title: "Metrics", body: "The numbers", notes: "", layout: "title-content" },
        { id: "s4", title: "Next quarter", body: "Goals and focus", notes: "", layout: "title-content" },
      ],
    },
  },
  // ---- Forms ----
  {
    id: "blank-form",
    type: "form",
    title: "Blank form",
    description: "Start from an empty form.",
    icon: "☷",
    content: { description: "", fields: [], submissions: [] },
  },
  {
    id: "contact-form",
    type: "form",
    title: "Contact form",
    description: "Name, email and a message.",
    icon: "✉",
    content: {
      description: "Get in touch and I'll respond as soon as I can.",
      fields: [
        { id: "f1", label: "Your name", type: "text", required: true, options: [] },
        { id: "f2", label: "Email address", type: "email", required: true, options: [] },
        { id: "f3", label: "Message", type: "paragraph", required: true, options: [] },
      ],
      submissions: [],
    },
  },
  {
    id: "feedback-form",
    type: "form",
    title: "Feedback survey",
    description: "Rating, multiple choice and comments.",
    icon: "★",
    content: {
      description: "Help us improve by sharing your feedback.",
      fields: [
        { id: "f1", label: "How would you rate us?", type: "rating", required: true, options: [] },
        { id: "f2", label: "What did you like most?", type: "radio", required: false, options: ["Speed", "Design", "Features", "Support"] },
        { id: "f3", label: "Anything else?", type: "paragraph", required: false, options: [] },
      ],
      submissions: [],
    },
  },
  {
    id: "event-form",
    type: "form",
    title: "Event registration",
    description: "Collect attendee details and preferences.",
    icon: "◧",
    content: {
      description: "Register for the event.",
      fields: [
        { id: "f1", label: "Full name", type: "text", required: true, options: [] },
        { id: "f2", label: "Email", type: "email", required: true, options: [] },
        { id: "f3", label: "Date", type: "date", required: true, options: [] },
        { id: "f4", label: "Dietary needs", type: "dropdown", required: false, options: ["None", "Vegetarian", "Vegan", "Other"] },
        { id: "f5", label: "Attending?", type: "yesno", required: true, options: [] },
      ],
      submissions: [],
    },
  },
];

const TYPE_LABEL: Record<DocType, string> = {
  doc: "Document",
  presentation: "Presentation",
  form: "Form",
};

export function TemplatesPage() {
  const [creating, setCreating] = useState<string | null>(null);
  const [error, setError] = useState("");

  const createFromTemplate = async (t: Template) => {
    setCreating(t.id);
    setError("");
    try {
      const { document: created } = await nexus.dashboard.create({
        type: t.type,
        title: t.title,
        content: t.content,
      });
      if (created?.id) {
        void nexus.tabs.navigate({ tabId: "", url: `nexus://${t.type}/${created.id}` });
      }
    } catch {
      setError(`Could not create “${t.title}”.`);
    } finally {
      setCreating(null);
    }
  };

  return (
    <div className="flex flex-col h-full overflow-y-auto">
      <div className="nx-frame nx-wire-notch nx-wire-corners shrink-0 p-5 border-b">
        <h1 className="text-[24px] font-black">Templates</h1>
        <p className="text-[12px] text-fg-muted mt-0.5">
          Pick a starting point. Everything is created locally in your dashboard — nothing is downloaded.
        </p>
        {error && <div className="mt-3 rounded border border-danger/40 bg-danger/10 px-3 py-2 text-[12px] text-danger">{error}</div>}
      </div>

      <div className="p-5 space-y-6">
        {(["doc", "presentation", "form"] as DocType[]).map((type) => (
          <section key={type}>
            <h2 className="text-[11px] font-bold text-fg-muted uppercase tracking-wider mb-3">{TYPE_LABEL[type]}s</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {TEMPLATES.filter((t) => t.type === type).map((t) => (
                <button
                  key={t.id}
                  onClick={() => void createFromTemplate(t)}
                  disabled={creating === t.id}
                  className="nx-frame nx-wire-corners nx-panel p-4 text-left transition-colors hover:border-accent/60 disabled:opacity-50"
                >
                  <span className="grid place-items-center h-10 w-10 rounded bg-accent/10 text-accent text-[20px]">{t.icon}</span>
                  <span className="block mt-3 text-[13px] font-semibold text-fg">{t.title}</span>
                  <span className="block mt-1 text-[11px] text-fg-muted leading-snug">{t.description}</span>
                  <span className="block mt-3 text-[10px] font-bold text-accent uppercase tracking-wider">
                    {creating === t.id ? "Creating…" : "Use template →"}
                  </span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

export default TemplatesPage;
