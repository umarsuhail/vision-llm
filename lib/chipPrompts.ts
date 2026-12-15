/** Prompts and text helpers for the chips under the current caption (the "Chip action" setting). */
import { sentenceMentions, splitSentences } from './captionText.ts';

/** "Ask about it": a new caption about one object, from the live camera. A description, not a question. */
export const askAboutPrompt = (term: string): string =>
  `Describe the ${term}: what it is, where it is, and what is happening with it.`;

/**
 * "Add detail": a close look at one object in the same picture. Of four wordings tried on moondream,
 * this one started on the object every time (7/7) and stayed on it; "Describe the X in detail"
 * drifted back to the whole scene.
 */
export const elaboratePrompt = (term: string): string =>
  `Look closely at the ${term}. Describe its colour, shape, material, any writing on it, and where it is.`;

/** Starts each added section, so it can be told apart from the caption when shown. */
const DETAIL_MARK = '▸ ';
const DETAIL_SPLIT = /\n{2,}(?=▸ )/;
/** At most this many sentences are added per topic. */
const MAX_DETAIL_SENTENCES = 4;
/** When no sentence names the topic, this many of the new ones are added instead. */
const FALLBACK_SENTENCES = 2;
/** A sentence that goes on about the thing (or person) just mentioned. */
const CARRIES_ON = /^["'(]?(?:it|its|it's|they|their|this|these|she|he|her|his)\b/i;
/** When every new sentence is kept, at most this many. */
const MAX_KEEP_ALL_SENTENCES = 6;

const normalize = (sentence: string) => sentence.toLowerCase().replace(/\s+/g, ' ').trim();
const labelFor = (term: string) => term.charAt(0).toUpperCase() + term.slice(1);

export type TopicDetail = { label: string; text: string };

/** The caption itself, and the sections added under it by "Add detail", in order. */
export const splitTopicDetails = (text: string): { main: string; details: TopicDetail[] } => {
  const [main, ...sections] = text.split(DETAIL_SPLIT);
  const details = sections
    .map((section) => {
      const body = section.slice(DETAIL_MARK.length);
      const colon = body.indexOf(': ');
      return colon > 0 ? { label: body.slice(0, colon).trim(), text: body.slice(colon + 2).trim() } : null;
    })
    .filter((detail): detail is TopicDetail => detail !== null);
  return { main: main.trim(), details };
};

/** Whether a section about `term` was already added under the caption. */
export const hasTopicDetail = (text: string, term: string): boolean =>
  splitTopicDetails(text).details.some((detail) => detail.label.toLowerCase() === term.trim().toLowerCase());

/**
 * The caption with a section about `term` added under it, taken from the model's `answer`. The
 * caption is kept word for word, so tapping topics never shortens it. Only sentences about the
 * topic are added, and none the caption already contains (small models tend to describe the
 * whole scene again). Returns null when the answer has nothing new.
 *
 * `label` names the section (default: the term), so one thing can get several ("Woman – Clothing",
 * "Woman – Mood"). `keepAll` keeps every new sentence, for answers that are about the subject
 * throughout (people choices), where filtering by the word would drop "The man in the middle…".
 */
export const addTopicDetail = (
  caption: string,
  term: string,
  answer: string,
  { label: sectionLabel, keepAll = false }: { label?: string; keepAll?: boolean } = {}
): string | null => {
  const known = new Set(splitSentences(caption).map(normalize));
  const fresh = splitSentences(answer).filter((sentence) => !known.has(normalize(sentence)));
  const heading = sectionLabel?.trim() || labelFor(term.trim());
  if (keepAll) {
    const kept = fresh.slice(0, MAX_KEEP_ALL_SENTENCES);
    return kept.length ? `${caption.trimEnd()}\n\n${DETAIL_MARK}${heading}: ${kept.join(' ')}` : null;
  }
  const label = term.trim().toLowerCase();
  const keyTerm = { label, head: label.split(/\s+/).pop() ?? label };
  // A sentence names the topic, or carries on about it ("It is knitted…") right after one that did.
  const onTopic: string[] = [];
  let previousKept = false;
  for (const sentence of fresh) {
    previousKept = sentenceMentions(sentence, keyTerm) || (previousKept && CARRIES_ON.test(sentence));
    if (previousKept) onTopic.push(sentence);
  }
  const kept = (onTopic.length > 0 ? onTopic : fresh.slice(0, FALLBACK_SENTENCES)).slice(0, MAX_DETAIL_SENTENCES);
  if (kept.length === 0) return null;
  return `${caption.trimEnd()}\n\n${DETAIL_MARK}${heading}: ${kept.join(' ')}`;
};
