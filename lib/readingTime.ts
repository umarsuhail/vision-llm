/**
 * How long a description should stay on screen before an automatic update may replace it, from
 * how long an average adult needs to read it.
 *
 * 238 words per minute is the average silent reading speed for non-fiction in English found by
 * Brysbaert (2019), a review of 190 studies. A second is added to find the text and look up at the
 * camera, and the result is kept between 2 s and 30 s.
 */
export const AVERAGE_WPM = 238;
/** Time to find the text and glance at the camera, before reading starts. */
const ORIENT_MS = 1000;
export const MIN_READING_MS = 2000;
export const MAX_READING_MS = 30_000;

export const countWords = (text: string): number => (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;

export function readingTimeMs(text: string): number {
  const ms = ORIENT_MS + (countWords(text) * 60_000) / AVERAGE_WPM;
  return Math.round(Math.min(MAX_READING_MS, Math.max(MIN_READING_MS, ms)));
}
