import { useEffect, useState } from "react";
import { nexus } from "../lib/api";
import { applyTheme, rgbTripletToHex } from "../lib/theme";
import type { Theme } from "@nexus/shared/types/browser";

/**
 * `nexus://brand` - the brand book.
 *
 * The artwork, the palette, the rules, and the files - inside the product
 * itself, so the brand is not a document somebody has to find and read but
 * a page the team can open.
 *
 * Everything on it is live. The palette is read from the theme tokens, so
 * the swatches cannot drift away from what the application actually
 * paints. The mark is the shipped file, not a copy of it.
 */

/** The assets the page shows, and what each one is for. */
const ASSETS = [
  {
    file: "brand/nexus-mark.svg",
    name: "The mark",
    use: "Inline use, on a dark field. The bare geometry, transparent.",
  },
  {
    file: "brand/nexus-icon.svg",
    name: "The badge",
    use: "The app icon, the installer, the taskbar. Never on a light field without it.",
  },
  {
    file: "brand/nexus-favicon.svg",
    name: "The favicon",
    use: "16 pixels and under. Redrawn, because the master's clearance is sub-pixel at that size.",
  },
  {
    file: "brand/nexus-lockup.svg",
    name: "The lockup",
    use: "The mark and the wordmark together, for a header or a splash.",
  },
  {
    file: "brand/nexus-mark-accent.svg",
    name: "The accent mark",
    use: "The green identity, for the green themes. The monochrome mark is the default.",
  },
];

/**
 * The mark studies.
 *
 * The alternatives that were drawn and set aside. They are kept because the
 * reason each one lost is worth knowing, and because "here is what else we
 * considered" is more useful than "here is the one we picked".
 */
const STUDIES = [
  {
    id: "a-the-gate",
    name: "The Gate",
    idea: "Shipped. The N in one shape language, with a diamond fitted to the break.",
  },
  {
    id: "a2-the-gate-lens",
    name: "The Gate, lens",
    idea:
      "The same letter with a lens for a node. Softer, but at small sizes the lens reads as a sliver rather than a point.",
  },
  {
    id: "b-the-hub",
    name: "The Hub",
    idea:
      "A junction of three connections. Clean and distinctive, but it reads as the share icon rather than as Nexus.",
  },
  {
    id: "c-the-gateway",
    name: "The Gateway",
    idea:
      "Two chamfered pillars and a node between them. The node touches both pillars, so it reads as a play button.",
  },
];

/** The palette, read from the live theme. */
const PALETTE = [
  { token: "--nx-bg", name: "Field", role: "The page itself." },
  { token: "--nx-surface", name: "Surface", role: "Cards and panels." },
  { token: "--nx-surface-2", name: "Raised", role: "Inputs and insets." },
  { token: "--nx-border", name: "Hairline", role: "Every edge in the product." },
  { token: "--nx-fg", name: "Foreground", role: "Text and marks." },
  { token: "--nx-fg-muted", name: "Muted", role: "Secondary text." },
  { token: "--nx-accent", name: "Accent", role: "Emphasis. The primary action." },
  { token: "--nx-accent-2", name: "Accent 2", role: "The gradient's other end." },
  { token: "--nx-success", name: "Success", role: "Working." },
  { token: "--nx-warning", name: "Warning", role: "Needs attention." },
  { token: "--nx-danger", name: "Danger", role: "Refused, or broken." },
];

/**
 * "--nx-surface-2" -> "surface2".
 *
 * The token object uses camelCase keys while the CSS properties use
 * kebab-case, so the palette has to translate rather than compare the two
 * spellings - the mismatch is exactly why the "Raised" row used to print an
 * empty hex.
 */
function tokenKey(token: string): string {
  return token
    .replace(/^--nx-/, "")
    .replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase());
}

const RULES = [
  {
    title: "Clear space",
    body: "Keep a margin of at least one stem width - 17 units of 100 - around the mark. Nothing enters it.",
  },
  {
    title: "Minimum size",
    body: "24 pixels for the bare mark, 32 for the badge. Below 24, use the favicon drawing, which was made for that distance.",
  },
  {
    title: "Never recolour",
    body: "The wire is the accent and the node is the accent's second. Recolouring the wire breaks the hierarchy the node depends on.",
  },
  {
    title: "Never rotate or stretch",
    body: "The mark is a letter. Letters do not lean.",
  },
  {
    title: "Never add a shadow",
    body: "The aura is already doing that job. A second one turns it back into a neon sign.",
  },
  {
    title: "The mark does not animate",
    body: "The geometry never moves. A brand needs one fixed thing to be itself.",
  },
];

export function BrandPage() {
  const [themes, setThemes] = useState<Theme[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [accent, setAccent] = useState("");

  /*
   * One read for both lists. This used to be a useMemo doing side effects,
   * which runs during render - twice under StrictMode - and it left the page
   * unable to reflect a later settings change because nothing re-ran it.
   */
  useEffect(() => {
    let alive = true;
    void Promise.all([nexus.themes.list(), nexus.settings.get()])
      .then(([all, settings]) => {
        if (!alive) return;
        setThemes(all);
        setActiveId(settings.themeId);
        setAccent(settings.accentColor);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // The accent row follows an override changed anywhere else while this page
  // is open - it is meant to show what the product paints, not a snapshot.
  useEffect(
    () =>
      nexus.events.on("settings:onChanged", (next) => {
        setActiveId(next.themeId);
        setAccent(next.accentColor);
      }),
    [],
  );

  const current = themes.find((t) => t.id === activeId) ?? themes[0];

  /** The token's live value, as a colour the browser can paint. */
  const colour = (token: string): string => `rgb(var(${token}) / 1)`;

  /**
   * The hex shown beside a palette row.
   *
   * The accent row shows the user's override when one is set, because that
   * is what the product is actually painting - the swatch next to it already
   * comes from the live CSS variable.
   */
  const hexFor = (token: string): string => {
    if (token === "--nx-accent" && accent) return accent;
    const raw = current
      ? (current.tokens as unknown as Record<string, string>)[tokenKey(token)]
      : undefined;
    return raw ? (rgbTripletToHex(raw) ?? "") : "";
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-8 py-8">
      {/* ---- hero ---- */}
      <header className="mb-10 flex flex-col items-center text-center">
        <img
          src="./brand/nexus-mark.svg"
          alt="The Nexus mark"
          width={96}
          height={96}
          className="mb-4 h-24 w-24 select-none"
          style={{ filter: "drop-shadow(0 0 30px rgb(var(--nx-accent) / 0.28))" }}
        />
        <h1 className="nx-gradient-text-3 text-[38px] font-black leading-none tracking-[0.16em]">
          NEXUS
        </h1>
        <p className="mt-3 max-w-xl text-[13px] leading-relaxed text-fg-muted">
          A bold geometric <span className="text-fg">N</span> whose diagonal is
          interrupted at its centre by a bright diamond. The N is the initial.
          The interruption is the idea: a nexus is the point where separate
          things meet, and the mark shows exactly that.
        </p>
      </header>

      {/* ---- the assets ---- */}
      <Section title="The artwork">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {ASSETS.map((a) => (
            <figure
              key={a.file}
              className="nx-card flex flex-col items-center gap-3 p-4"
            >
              <div className="grid h-24 w-full place-items-center rounded-md bg-surface-2">
                <img
                  src={`./${a.file}`}
                  alt={a.name}
                  className="max-h-20 max-w-[85%] select-none"
                />
              </div>
              <figcaption className="text-center">
                <span className="block text-[12.5px] font-semibold">{a.name}</span>
                <span className="mt-1 block text-[11px] leading-snug text-fg-muted">
                  {a.use}
                </span>
              </figcaption>
            </figure>
          ))}
        </div>
      </Section>

      {/*
        The mark studies.

        The alternatives that were drawn and rejected, kept because the
        reason each one lost is worth knowing. The mark is the only one
        that got shipped; these are the ones that did not.
      */}
      <Section
        title="Mark studies"
        note="The directions that were drawn and set aside, and why."
      >
        <div className="grid gap-3 sm:grid-cols-3">
          {STUDIES.map((s) => (
            <figure
              key={s.id}
              className="nx-card flex flex-col items-center gap-3 p-4"
            >
              <div className="grid h-24 w-full place-items-center rounded-md bg-surface-2">
                <img
                  src={`./brand/studies/${s.id}.svg`}
                  alt={s.name}
                  className="max-h-20 max-w-[85%] select-none"
                />
              </div>
              <figcaption className="text-center">
                <span className="block text-[12.5px] font-semibold">{s.name}</span>
                <span className="mt-1 block text-[11px] leading-snug text-fg-muted">
                  {s.idea}
                </span>
              </figcaption>
            </figure>
          ))}
        </div>
      </Section>

      {/* ---- the palette ---- */}
      <Section
        title="The palette"
        note="These are read from the live theme. They cannot drift away from what the product paints."
      >
        <div className="nx-card overflow-hidden">
          {PALETTE.map((p) => (
            <div
              key={p.token}
              className="flex items-center gap-3 border-b border-border/50 px-4 py-2.5 last:border-b-0"
            >
              <span
                className="h-8 w-8 shrink-0 rounded-md border border-border"
                style={{ background: colour(p.token) }}
                aria-hidden
              />
              <span className="w-28 shrink-0 text-[12.5px] font-semibold">
                {p.name}
              </span>
              <code className="nx-mono w-40 shrink-0 text-fg-muted">
                {p.token}
              </code>
              <span className="min-w-0 flex-1 text-[11.5px] text-fg-muted">
                {p.role}
              </span>
              <code className="nx-mono shrink-0 text-fg-muted">
                {hexFor(p.token)}
              </code>
            </div>
          ))}
        </div>
      </Section>

      {/* ---- the themes ---- */}
      <Section
        title="The themes"
        note={`The mark is monochrome by default. The green identities are shipped as themes, so nothing is lost - and every one of them restyles the whole product, because every colour in the application is a token.${
          accent ? ` Accent is currently overridden to ${accent}.` : ""
        }`}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {themes.map((t) => (
            <button
              key={t.id}
              aria-pressed={t.id === current?.id}
              onClick={() => {
                // Paint first, persist second. applyTheme re-applies the
                // user's accent override on top of the new theme.
                setActiveId(t.id);
                void nexus.themes
                  .apply({ id: t.id })
                  .then((applied) => applyTheme(applied))
                  .catch(() => {});
                void nexus.settings
                  .update({ patch: { themeId: t.id } })
                  .catch(() => {});
              }}
              className="nx-card flex items-center gap-3 p-3 text-left transition-colors hover:bg-surface-2"
              style={{
                borderColor:
                  t.id === current?.id
                    ? "rgb(var(--nx-accent) / 0.5)"
                    : undefined,
              }}
            >
              <span className="flex shrink-0 gap-1">
                {(["bg", "surface", "accent", "fg"] as const).map((k) => (
                  <span
                    key={k}
                    className="h-7 w-7 rounded-md border border-border"
                    style={{
                      background: `rgb(${t.tokens[k]} / 1)`,
                    }}
                    aria-hidden
                  />
                ))}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[12.5px] font-semibold">
                  {t.name}
                </span>
                <span className="nx-mono block text-fg-muted">
                  {t.id} · {t.variant}
                </span>
              </span>
              {t.id === current?.id && (
                <span className="nx-badge nx-badge-accent shrink-0">Active</span>
              )}
            </button>
          ))}
        </div>
      </Section>

      {/* ---- the rules ---- */}
      <Section title="The rules">
        <div className="grid gap-3 sm:grid-cols-2">
          {RULES.map((r) => (
            <div key={r.title} className="nx-card px-4 py-3">
              <p className="text-[12.5px] font-semibold">{r.title}</p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-fg-muted">
                {r.body}
              </p>
            </div>
          ))}
        </div>
      </Section>

      {/* ---- the geometry ---- */}
      <Section
        title="The geometry"
        note="Everything is drawn on a hundred by a hundred grid. The diagonal is a parallelogram whose horizontal width equals the stem weight, which is what makes the letter read as an N rather than as an H with a slash through it."
      >
        <div className="nx-card overflow-hidden">
          {[
            ["Stem weight", "17"],
            ["Left stem", "x 13-30, y 8-92"],
            ["Right stem", "x 70-87, y 8-92"],
            ["Diagonal axis", "(30, 8) to (70, 92)"],
            ["Break in the wire", "y 43 / y 57"],
            ["Node", "centre (50, 50), half-diagonal 8"],
          ].map(([k, v]) => (
            <div
              key={k}
              className="flex items-baseline gap-4 border-b border-border/50 px-4 py-2.5 last:border-b-0"
            >
              <span className="w-40 shrink-0 text-[12px] text-fg-muted">{k}</span>
              <code className="nx-mono">{v}</code>
            </div>
          ))}
        </div>
      </Section>

      <p className="mt-8 text-center text-[11.5px] text-fg-muted">
        The artwork lives in{" "}
        <code className="nx-mono">resources/brand/</code>. It is generated from
        one source, and the build fails if the launch splash and the artwork
        ever disagree.
      </p>
    </div>
  );
}

/** A titled block on the page. */
function Section({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mb-9">
      <div className="mb-3 flex items-baseline gap-3">
        <h2 className="text-[10px] font-semibold uppercase tracking-[0.22em] text-accent">
          {title}
        </h2>
        {note && (
          <p className="min-w-0 flex-1 text-[11.5px] leading-snug text-fg-muted">
            {note}
          </p>
        )}
      </div>
      {children}
    </section>
  );
}
