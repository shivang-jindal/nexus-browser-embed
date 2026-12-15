import { shortHash } from "./id";

export type BadgeTone =
  | "neutral"
  | "accent"
  | "success"
  | "warning"
  | "danger";

export const BADGE_TONE_CLASSES: Record<BadgeTone, string> = {
  neutral:
    "bg-surface-2 text-fg-muted border-border",
  accent:
    "bg-accent/15 text-accent border-accent/30",
  success:
    "bg-success/15 text-success border-success/30",
  warning:
    "bg-warning/15 text-warning border-warning/30",
  danger:
    "bg-danger/15 text-danger border-danger/30",
};

export function toneFromKey(key: string): BadgeTone {
  const tones: BadgeTone[] = [
    "neutral",
    "accent",
    "success",
    "warning",
    "danger",
  ];
  const idx = Math.abs(parseInt(shortHash(key, 4), 36)) % tones.length;
  return tones[idx] ?? "neutral";
}

export function badgeInitials(input: string, limit = 2): string {
  const parts = input.trim().split(/\s+/).filter(Boolean);
  const chosen = parts.slice(0, limit);
  if (chosen.length === 0) return "?";
  return chosen
    .map((part) => part.codePointAt(0))
    .filter((cp): cp is number => cp != null)
    .map((cp) => String.fromCodePoint(cp).toUpperCase())
    .join("");
}

export function avatarGradient(key: string): string {
  const hash = shortHash(key + key, 8);
  const h1 = Math.abs(parseInt(hash.slice(0, 4), 36)) % 360;
  const h2 = (h1 + 120 + (Math.abs(parseInt(hash.slice(4), 36)) % 80)) % 360;
  return `linear-gradient(135deg, hsl(${h1} 80% 55%) 0%, hsl(${h2} 80% 50%) 100%)`;
}

export function formatCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  if (n < 1_000_000_000) return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0)}M`;
  return `${(n / 1_000_000_000).toFixed(1)}B`;
}
