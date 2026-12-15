import { useCallback, useEffect, useState } from "react";
import { nexus } from "../lib/api";

/**
 * Default search engine, with user-defined engines.
 *
 * Built-in engines cannot be removed - that guarantee is the reason they live
 * in code rather than in the same table as the user's own. A user who deletes
 * every custom engine still has somewhere to search.
 */

type Engine = { id: string; name: string; urlTemplate: string };

/** Must match CUSTOM_PREFIX in the main process. */
const CUSTOM_PREFIX = "user_";

export function SearchEnginePicker({
  value,
  onPick,
}: {
  value: string;
  onPick: (id: string) => void;
}) {
  const [engines, setEngines] = useState<Engine[]>([]);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [template, setTemplate] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    void nexus.search.engines().then(setEngines).catch(() => {});
  }, []);
  useEffect(load, [load]);

  const builtIn = engines.filter((e) => !e.id.startsWith(CUSTOM_PREFIX));
  const custom = engines.filter((e) => e.id.startsWith(CUSTOM_PREFIX));

  return (
    <div className="border-b border-border/40 py-3">
      <div className="flex items-center justify-between gap-4">
        <span className="text-[13px]">Default search engine</span>
        <div className="flex shrink-0 items-center gap-2">
          <select
            value={value}
            onChange={(e) => onPick(e.target.value)}
            aria-label="Default search engine"
            className="nx-field h-9 min-w-[160px] px-3 text-[13px]"
          >
            {builtIn.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
            {custom.length > 0 && (
              <optgroup label="Your engines">
                {custom.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <button
            className="nx-btn nx-btn-ghost h-9 px-3 text-[12px]"
            onClick={() => {
              setAdding((v) => !v);
              setError("");
            }}
          >
            {adding ? "Cancel" : "Add…"}
          </button>
        </div>
      </div>

      {adding && (
        <div className="mt-3 space-y-2 rounded-md border border-border/60 p-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name, e.g. Hacker News"
            aria-label="Search engine name"
            className="nx-field h-9 w-full px-3 text-[12.5px]"
          />
          <input
            value={template}
            onChange={(e) => setTemplate(e.target.value)}
            placeholder="https://example.com/search?q=%s"
            aria-label="Search URL template"
            className="nx-field h-9 w-full px-3 font-mono text-[11.5px]"
          />
          <p className="text-[10.5px] text-fg-muted">
            Put <code className="text-accent">%s</code> once, where the search
            term should go. http and https only.
          </p>
          {error && (
            <p className="text-[11px]" style={{ color: "rgb(var(--nx-danger))" }}>
              {error}
            </p>
          )}
          <button
            disabled={busy || !name || !template}
            className="nx-btn nx-btn-primary px-3 py-1.5 text-[12px] disabled:opacity-50"
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await nexus.search.addEngine({ name, urlTemplate: template });
                setName("");
                setTemplate("");
                setAdding(false);
                load();
              } catch (err) {
                setError(String(err instanceof Error ? err.message : err));
              } finally {
                setBusy(false);
              }
            }}
          >
            Save engine
          </button>
        </div>
      )}

      {custom.length > 0 && (
        <div className="mt-3 space-y-1">
          {custom.map((e) => (
            <div key={e.id} className="flex items-center gap-2 text-[11.5px]">
              <span className="min-w-0 flex-1 truncate font-mono text-fg-muted">
                {e.urlTemplate}
              </span>
              <button
                className="nx-btn nx-btn-ghost h-6 px-2 text-[11px]"
                aria-label={`Use ${e.name}`}
                onClick={() => onPick(e.id)}
                disabled={value === e.id}
              >
                {value === e.id ? "In use" : "Use"}
              </button>
              <button
                className="nx-btn nx-btn-ghost h-6 w-6 text-[11px]"
                style={{ color: "rgb(var(--nx-danger))" }}
                aria-label={`Remove ${e.name}`}
                onClick={async () => {
                  await nexus.search.removeEngine({ id: e.id });
                  load();
                }}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}