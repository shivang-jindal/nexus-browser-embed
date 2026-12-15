import type { Theme } from "@nexus/shared/types/browser";

/**
 * Writes a Theme's tokens onto :root as `--nx-*` custom properties.
 * Colour tokens are "R G B" triplets (enforced by ThemeSchema); the rest are
 * copied verbatim because they are already valid CSS values.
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

function kebab(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  const t = theme.tokens as unknown as Record<string, string>;

  for (const key of COLOR_KEYS) {
    root.style.setProperty(`--nx-${kebab(key)}`, t[key] ?? "");
  }

  for (const key of ["shadowSm", "shadowMd", "shadowLg", "shadowGlow"] as const) {
    root.style.setProperty(`--nx-${kebab(key)}`, t[key] ?? "");
  }
  for (const key of ["radiusSm", "radiusMd", "radiusLg", "radiusXl"] as const) {
    root.style.setProperty(`--nx-${kebab(key)}`, t[key] ?? "");
  }
  for (const key of ["easeSnappy", "easeBouncy", "easeSmooth"] as const) {
    root.style.setProperty(`--nx-${kebab(key)}`, t[key] ?? "");
  }

  root.dataset.theme = theme.id;
  root.dataset.variant = theme.variant;
  root.style.colorScheme = theme.variant;
}

/** Bootstraps the stored theme as early as possible. */
export async function initTheme(): Promise<Theme | null> {
  const themes = await window.nexus.themes.list();
  const settings = await window.nexus.settings.get();
  const chosen =
    themes.find((t) => t.id === settings.themeId) ?? themes[0] ?? null;
  if (chosen) applyTheme(chosen);
  return chosen;
}