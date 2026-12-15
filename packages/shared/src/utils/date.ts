export function formatRelative(input: Date | number | string): string {
  const now = Date.now();
  const then = input instanceof Date ? input.getTime() : new Date(input).getTime();
  const diffMs = now - then;
  const diffSec = Math.round(diffMs / 1000);
  if (diffSec < 45) return "just now";
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 45) return `${diffMin}m ago`;
  const diffHour = Math.round(diffMin / 60);
  if (diffHour < 24) return `${diffHour}h ago`;
  const diffDay = Math.round(diffHour / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  const diffWeek = Math.round(diffDay / 7);
  if (diffWeek < 4) return `${diffWeek}w ago`;
  const diffMonth = Math.round(diffDay / 30);
  if (diffMonth < 12) return `${diffMonth}mo ago`;
  const diffYear = Math.round(diffDay / 365);
  return `${diffYear}y ago`;
}

export function formatCompactDate(input: Date | number | string): string {
  const date = input instanceof Date ? input : new Date(input);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatCompactTime(input: Date | number | string): string {
  const date = input instanceof Date ? input : new Date(input);
  const h = String(date.getHours()).padStart(2, "0");
  const m = String(date.getMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

export function formatDateTime(input: Date | number | string): string {
  return `${formatCompactDate(input)} ${formatCompactTime(input)}`;
}

export function isToday(input: Date | number | string): boolean {
  const date = input instanceof Date ? input : new Date(input);
  const now = new Date();
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
}

export function startOfDay(input: Date | number | string): Date {
  const d = new Date(input instanceof Date ? input : new Date(input));
  d.setHours(0, 0, 0, 0);
  return d;
}

export function endOfDay(input: Date | number | string): Date {
  const d = new Date(input instanceof Date ? input : new Date(input));
  d.setHours(23, 59, 59, 999);
  return d;
}

export function clampTimestamp(
  value: number,
  min?: number | null,
  max?: number | null,
): number {
  if (min != null && value < min) return min;
  if (max != null && value > max) return max;
  return value;
}
