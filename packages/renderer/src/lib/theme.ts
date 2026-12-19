import type { Theme } from "@nexus/shared/types/browser";

/**
 * The renderer side of theming.
 *
 * A theme is just data: twenty-two tokens that are written onto :root as
 * `--nx-*` custom properties. Because every colour in the application is
 * expressed through those properties, applying a theme restyles the whole
 * product without a component knowing a theme exists.
 *
 * Two things sit on top of the theme itself:
 *
 *  - the variant (`dark` | `light`), mirrored onto `data-variant` so CSS can
 *    react to it and onto `color-scheme` so native controls (scrollbars,
 *    form widgets) follow;
 *  - the user's accent override, applied last so it wins over the theme's
 *    own accent, and removable again without reloading.
 */

const COLOR_KEYS = [
  "bg",
  "surface",
  "surface2",
  "border",
  "fg",
  "fgMuted",
  "accent",
  "accent2",
  "success",
  "warning",
  "danger",
] as const;

const SHADOW_KEYS = ["shadowSm", "shadowMd", "shadowLg", "shadowGlow"] as const;
const RADIUS_KEYS = ["radiusSm", "radiusMd", "radiusLg", "radiusXl"] as const;
const EASE_KEYS = ["easeSnappy", "easeBouncy", "easeSmooth"] as const;

function kebab(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

/** Parse a "R G B" triplet, or null when it is not one. */
function triplet(value: string): [number, number, number] | null {
  const m = /^(\d{1,3}) (\d{1,3}) (\d{1,3})$/.exec(value.trim());
  if (!m) return null;
  const parts = [Number(m[1]), Number(m[2]), Number(m[3])] as const;
  return parts.every((n) => n >= 0 && n <= 255) ? [...parts] : null;
}

/** Blend `from` toward `to` by `amount` (0-1), channel by channel. */
function mixTriplets(from: string, to: string, amount: number): string {
  const a = triplet(from);
  const b = triplet(to);
  if (!a || !b) return from;
  return a
    .map((channel, i) => Math.round(channel + (b[i]! - channel) * amount))
    .join(" ");
}

/**
 * "#00e676" -> "0 230 118".
 *
 * Returns null for anything that is not a six-digit hex colour, so callers
 * can reject a bad value instead of writing it into a CSS variable.
 */
export function hexToRgbTriplet(hex: string): string | null {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return null;
  const n = Number.parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

/** "0 230 118" -> "#00e676". Null when the value is not a triplet. */
export function rgbTripletToHex(value: string): string | null {
  const t = triplet(value);
  if (!t) return null;
  return `#${t.map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Every CSS custom property a theme defines, keyed by property name.
 *
 * Derived tokens live here too. `--nx-fg-muted-readable` is the "secondary
 * text you still have to read" colour used by captions and code: it is
 * fgMuted pulled toward fg, so it is always at least as readable as the
 * audited fgMuted rather than being a fixed dark-theme grey that turns
 * invisible on a light field.
 */
export function themeCssVars(theme: Theme): Record<string, string> {
  const t = theme.tokens as unknown as Record<string, string>;
  const vars: Record<string, string> = {};

  for (const key of [...COLOR_KEYS, ...SHADOW_KEYS, ...RADIUS_KEYS, ...EASE_KEYS]) {
    vars[`--nx-${kebab(key)}`] = t[key] ?? "";
  }

  vars["--nx-fg-muted-readable"] = mixTriplets(
    t.fgMuted ?? "0 0 0",
    t.fg ?? "0 0 0",
    0.35,
  );

  return vars;
}

/** The theme currently painted, so an override can be undone later. */
let activeTheme: Theme | null = null;

/** The accent override currently in force; empty means "theme accent". */
let activeAccent = "";

/**
 * Writes a Theme's tokens onto :root as `--nx-*` custom properties.
 * Colour tokens are "R G B" triplets (enforced by ThemeSchema); the rest are
 * copied verbatim because they are already valid CSS values.
 *
 * A user accent override, if one is set, is re-applied afterwards: it is a
 * preference that sits on top of whichever theme is chosen, so switching
 * theme must not silently discard it.
 */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;

  for (const [name, value] of Object.entries(themeCssVars(theme))) {
    root.style.setProperty(name, value);
  }

  root.dataset.theme = theme.id;
  root.dataset.variant = theme.variant;
  root.style.colorScheme = theme.variant;
  activeTheme = theme;

  if (activeAccent) applyAccentOverride(activeAccent);
}

/**
 * Applies the user's accent on top of the active theme.
 *
 * Empty (or invalid) clears the override and restores the theme's own accent
 * and glow. The glow is regenerated from the override rather than left as the
 * theme's, because a green halo around a blue accent is exactly the kind of
 * half-applied theming this is meant to avoid.
 */
export function applyAccentOverride(accentColor: string): void {
  const root = document.documentElement;
  const override = accentColor ? hexToRgbTriplet(accentColor) : null;

  if (!override) {
    activeAccent = "";
    if (activeTheme) {
      root.style.setProperty("--nx-accent", activeTheme.tokens.accent);
      root.style.setProperty("--nx-shadow-glow", activeTheme.tokens.shadowGlow);
    }
    root.dataset.accent = "theme";
    return;
  }

  activeAccent = accentColor;
  root.style.setProperty("--nx-accent", override);
  root.style.setProperty(
    "--nx-shadow-glow",
    `0 0 0 1px rgb(${override} / 0.45), 0 0 24px rgb(${override} / 0.25)`,
  );
  root.dataset.accent = "custom";
}

/** The accent currently painted, as hex - for a colour input's value. */
export function currentAccentHex(): string {
  const root = document.documentElement;
  const raw =
    root.style.getPropertyValue("--nx-accent") ||
    (typeof getComputedStyle === "function"
      ? getComputedStyle(root).getPropertyValue("--nx-accent")
      : "");
  return rgbTripletToHex(raw) ?? "#000000";
}

/** Applies a theme by id, falling back to the first known theme. */
async function applyThemeById(
  themeId: string,
  accentColor: string,
): Promise<void> {
  try {
    const themes = await window.nexus.themes.list();
    const theme = themes.find((t) => t.id === themeId) ?? themes[0];
    if (!theme) return;
    applyTheme(theme);
    applyAccentOverride(accentColor);
  } catch {
    /* keep the theme that is already painted */
  }
}

let watching = false;

/**
 * Keeps the painted theme in step with settings, whichever surface changed
 * them - the themes gallery, the settings page, the welcome flow, the brand
 * book or another window. Without this, every page that wrote `themeId` had
 * to remember to re-apply the theme itself, and the ones that forgot left
 * the app painting one theme while settings said another.
 */
function watchSettings(): void {
  if (watching) return;
  watching = true;

  window.nexus.events.on("settings:onChanged", (next) => {
    if (next.themeId !== activeTheme?.id) {
      void applyThemeById(next.themeId, next.accentColor);
      return;
    }
    applyAccentOverride(next.accentColor);
  });
}

/** Bootstraps the stored theme as early as possible. */
export async function initTheme(): Promise<Theme | null> {
  const [themes, settings] = await Promise.all([
    window.nexus.themes.list(),
    window.nexus.settings.get(),
  ]);
  const chosen =
    themes.find((t) => t.id === settings.themeId) ?? themes[0] ?? null;
  if (chosen) {
    applyTheme(chosen);
    applyAccentOverride(settings.accentColor);
  }
  watchSettings();
  return chosen;
}
