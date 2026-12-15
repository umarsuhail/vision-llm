/**
 * Spots a model stuck in a loop: the end of its reply is one short piece of text over and over
 * ("In : ) In : ) In : ) …", a run of soft hyphens, the same sentence again and again).
 * Used on the server to stop generating, and in the page to cut the loop off the caption.
 */

export type RepetitionOptions = {
  /** The repeated run must cover at least this many characters. */
  minSpan?: number;
  /** Longest repeated piece looked for, in characters. */
  maxUnit?: number;
  /** Only the last `window` characters are searched (positions are still reported in the whole text). */
  window?: number;
};

/** Pieces shorter than this must repeat at least 5 times; longer ones (sentences) 3 times. */
const SHORT_UNIT = 20;

/**
 * Returns where the repeated run at the end of `text` starts, or -1 when the text does not end in
 * a loop. A loop the model already left behind is not reported.
 */
export function findRepetitionLoop(
  text: string,
  { minSpan = 40, maxUnit = 200, window = Infinity }: RepetitionOptions = {}
): number {
  const offset = Math.max(0, text.length - window);
  const tail = offset > 0 ? text.slice(offset) : text;
  const end = tail.length;
  let best = -1;

  for (let unit = 1; unit <= maxUnit && unit * 3 <= end; unit++) {
    const piece = tail.slice(end - unit);
    let start = end - unit;
    while (start - unit >= 0 && tail.startsWith(piece, start - unit)) start -= unit;
    const repeats = (end - start) / unit;
    const needed = unit < SHORT_UNIT ? 5 : 3;
    if (repeats >= needed && end - start >= minSpan && (best === -1 || start < best)) best = start;
  }

  return best === -1 ? -1 : offset + best;
}

/** A complete sentence: text up to ".", "!" or "?" followed by a space or the end. */
const SENTENCE = /[^.!?\n]+[.!?]+(?=\s|$)/g;

/**
 * Returns where the first sentence that already appeared earlier starts its second copy, or -1.
 * Catches loops of whole sentences, which can be too long for findRepetitionLoop, such as a cycle
 * of four sentences repeated over and over. Sentences shorter than `minLength` ("Yes.") are ignored.
 */
export function findRepeatedSentence(text: string, minLength = 20): number {
  const seen = new Set<string>();
  SENTENCE.lastIndex = 0;
  for (let match = SENTENCE.exec(text); match; match = SENTENCE.exec(text)) {
    const sentence = match[0].trim().toLowerCase().replace(/\s+/g, ' ');
    if (sentence.length < minLength) continue;
    if (seen.has(sentence)) return match.index + (match[0].length - match[0].trimStart().length);
    seen.add(sentence);
  }
  return -1;
}

/** Where a reply starts to degenerate (a character loop at the end, or a repeated sentence), or -1. */
export function findDegeneration(text: string, options: RepetitionOptions = {}): number {
  const positions = [findRepetitionLoop(text, options), findRepeatedSentence(text)].filter((at) => at !== -1);
  return positions.length ? Math.min(...positions) : -1;
}
