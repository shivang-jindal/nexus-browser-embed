import { useState } from "react";
import { ACCENT_PRESETS, isHexColor } from "@nexus/shared/types/browser";
import { applyAccentOverride, currentAccentHex } from "../lib/theme";
import { patchSettings, useSettingsSnapshot } from "../lib/settings";

/**
 * Accent override control.
 *
 * The override is stored in settings as `accentColor` and applied on top of
 * whichever theme is active; the empty string means "follow the theme". Both
 * the presets and the custom field go through the same `#rrggbb` validator the
 * settings schema uses, so the UI cannot offer a value the IPC layer would
 * reject.
 */
export function AccentPicker() {
  const s = useSettingsSnapshot();
  const current = s?.accentColor ?? "";
  /** What the user is typing, before it is valid enough to apply. */
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const choose = (hex: string): void => {
    // Paint first, persist second: the swatch should answer the click, not
    // the IPC round trip.
    applyAccentOverride(hex);
    setError(null);
    setDraft(null);
    void patchSettings({ accentColor: hex }).catch(() => {});
  };

  const commitDraft = (): void => {
    if (draft === null) return;
    const raw = draft.trim().toLowerCase();
    if (raw === "") {
      choose("");
      return;
    }
    const hex = raw.startsWith("#") ? raw : `#${raw}`;
    if (!isHexColor(hex)) {
      setError("Enter a six-digit hex colour, e.g. #00e676.");
      return;
    }
    choose(hex);
  };

  const effective = currentAccentHex();

  return (
    <div className="mt-6">
      <h2 className="mb-1 text-[15px] font-semibold">Accent colour</h2>
      <p className="mb-3 text-[12px] text-fg-muted">
        Overrides the accent of the active theme. Everything else - surfaces,
        text, semantic colours - stays with the theme.
      </p>

      <div className="flex flex-wrap items-center gap-2">
        {ACCENT_PRESETS.map((p) => {
          const selected = current.toLowerCase() === p.hex;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => choose(p.hex)}
              aria-label={p.name}
              aria-pressed={selected}
              title={`${p.name} ${p.hex}`}
              className="grid h-7 w-7 place-items-center rounded-md border transition-transform hover:-translate-y-0.5"
              style={{
                background: p.hex,
                borderColor: selected
                  ? "rgb(var(--nx-fg))"
                  : "rgb(var(--nx-border))",
                boxShadow: selected
                  ? `0 0 0 2px rgb(var(--nx-bg)), 0 0 0 3px ${p.hex}`
                  : undefined,
              }}
            >
              {selected && (
                <span
                  className="text-[11px] font-bold"
                  // Pick the readable check colour for the swatch.
                  style={{
                    color:
                      luminanceOf(p.hex) > 0.5 ? "#000000" : "#ffffff",
                  }}
                  aria-hidden
                >
                  ✓
                </span>
              )}
            </button>
          );
        })}

        <label
          className="grid h-7 w-7 cursor-pointer place-items-center rounded-md border border-border bg-surface-2 text-[12px]"
          title="Custom colour"
        >
          <span aria-hidden>+</span>
          <input
            type="color"
            value={current || effective}
            onChange={(e) => choose(e.target.value)}
            aria-label="Custom accent colour"
            className="sr-only"
          />
        </label>

        <input
          type="text"
          value={draft ?? current}
          placeholder={effective}
          spellCheck={false}
          onChange={(e) => {
            setDraft(e.target.value);
            setError(null);
          }}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitDraft();
            if (e.key === "Escape") {
              setDraft(null);
              setError(null);
            }
          }}
          aria-label="Accent hex colour"
          aria-invalid={error !== null}
          className="nx-field h-8 w-28 px-2 font-mono text-[12px]"
        />

        <button
          type="button"
          onClick={() => choose("")}
          disabled={current === ""}
          className="nx-btn nx-btn-ghost h-8 px-3 text-[12px] disabled:opacity-40"
        >
          Reset to theme
        </button>
      </div>

      {error ? (
        <p className="mt-2 text-[11px] text-danger" role="alert">
          {error}
        </p>
      ) : (
        <p className="mt-2 text-[11px] text-fg-muted">
          {current
            ? `Override active: ${current}`
            : "Following the theme's own accent."}
        </p>
      )}
    </div>
  );
}

/** Perceived brightness of a hex colour, 0-1, for readable check marks. */
function luminanceOf(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}
