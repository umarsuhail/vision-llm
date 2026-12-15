export type CaptionHistoryItem = { text: string; time: number };
export type CaptionHistoryGroup = { prompt: string; items: CaptionHistoryItem[] };

/** Upper bound on items kept across all prompt groups so the sidebar stays bounded on long runs. */
export const MAX_HISTORY_ITEMS = 200;

export const countHistoryItems = (groups: CaptionHistoryGroup[]): number =>
  groups.reduce((sum, group) => sum + group.items.length, 0);

/**
 * Drops the oldest items (from the bottom-most groups) until the total is within `maxItems`.
 * Groups are ordered most-recent first and items within a group newest first.
 */
const trimHistory = (groups: CaptionHistoryGroup[], maxItems: number): CaptionHistoryGroup[] => {
  let excess = countHistoryItems(groups) - maxItems;
  if (excess <= 0) return groups;
  const result: CaptionHistoryGroup[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const group = groups[i];
    if (excess <= 0) {
      result.unshift(group);
      continue;
    }
    const keep = Math.max(0, group.items.length - excess);
    excess -= group.items.length - keep;
    if (keep > 0) result.unshift({ ...group, items: group.items.slice(0, keep) });
  }
  return result;
};

/**
 * Returns the history with `text` recorded under `prompt`.
 *
 * - Consecutive identical captions for the same prompt are not duplicated (a static scene
 *   would otherwise add an entry every capture).
 * - Item times are kept strictly increasing within a group so they are safe React keys.
 * - The total number of items is capped at `maxItems`.
 *
 * Returns the same array instance when nothing changes so React can skip the render.
 */
export function appendHistory(
  prev: CaptionHistoryGroup[],
  text: string,
  prompt: string,
  time: number,
  maxItems: number = MAX_HISTORY_ITEMS
): CaptionHistoryGroup[] {
  if (!text) return prev;

  const existingIndex = prev.findIndex((group) => group.prompt === prompt);
  if (existingIndex === -1) {
    return trimHistory([{ prompt, items: [{ text, time }] }, ...prev], maxItems);
  }

  const target = prev[existingIndex];
  const newest = target.items[0];
  if (newest && newest.text === text) {
    if (existingIndex === 0) return prev;
    const reordered = [...prev];
    reordered.splice(existingIndex, 1);
    return [target, ...reordered];
  }

  const safeTime = newest ? Math.max(time, newest.time + 1) : time;
  const nextGroup: CaptionHistoryGroup = {
    ...target,
    items: [{ text, time: safeTime }, ...target.items]
  };
  const rest = [...prev];
  rest.splice(existingIndex, 1);
  return trimHistory([nextGroup, ...rest], maxItems);
}

/**
 * Returns the history with the caption `oldText` under `prompt` replaced by `newText`, keeping its
 * time and place (used when a chip rewrites a caption). When `oldText` is no longer there, for
 * example because it was trimmed away, `newText` is added as a new caption at `time`.
 */
export function replaceHistoryText(
  prev: CaptionHistoryGroup[],
  prompt: string,
  oldText: string,
  newText: string,
  time: number
): CaptionHistoryGroup[] {
  const groupIndex = prev.findIndex((group) => group.prompt === prompt);
  const itemIndex = groupIndex === -1 ? -1 : prev[groupIndex].items.findIndex((item) => item.text === oldText);
  if (itemIndex === -1) return appendHistory(prev, newText, prompt, time);
  if (oldText === newText) return prev;

  const group = prev[groupIndex];
  const items = group.items.map((item, index) => (index === itemIndex ? { ...item, text: newText } : item));
  return prev.map((other, index) => (index === groupIndex ? { ...group, items } : other));
}
