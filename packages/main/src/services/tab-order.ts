/**
 * Tab strip ordering.
 *
 * Pure, because the interesting part is the index arithmetic: the strip sends
 * positions into the full list (pinned tabs included), while the controller
 * keeps pinned tabs grouped at the front. Getting that wrong is how a drag
 * silently does nothing, and a window is a heavy thing to launch just to check
 * it.
 */

/**
 * Move the tab at `from` to `to`, keeping pinned tabs in front.
 *
 * `to` is the destination index AFTER the tab has been removed, which is what
 * the strip computes (it adjusts the drop index for the removal before
 * sending). Out-of-range positions are ignored rather than clamped, because a
 * stale index means the strip and the engine disagree and the honest answer
 * is to leave the order alone.
 */
export function reorderTabs(
  order: readonly string[],
  from: number,
  to: number,
  isPinned: (id: string) => boolean,
): string[] {
  const current = [...order];
  if (from === to) return current;
  if (from < 0 || from >= current.length) return current;

  const [moved] = current.splice(from, 1);
  if (moved === undefined) return current;

  const target = Math.max(0, Math.min(to, current.length));
  current.splice(target, 0, moved);

  // Pinned tabs always sit at the front, in their relative order.
  const pinned = current.filter((id) => isPinned(id));
  const rest = current.filter((id) => !isPinned(id));
  return [...pinned, ...rest];
}
