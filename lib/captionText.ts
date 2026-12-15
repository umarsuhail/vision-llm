/**
 * Pure text helpers for model responses: marker parsing, "Revised Answer" splitting, sentence
 * splitting and key-term extraction for the focus chips. No React or DOM, so they are unit tested.
 */

import { findDegeneration } from './repetition.ts';

const MARKER_PATTERNS = [
  { start: '<start of description>', end: '<end of description>' },
  { start: '<start of detailed answer>', end: '<end of detailed answer>' }
];

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const MARKER_REGEX = new RegExp(
  MARKER_PATTERNS.flatMap(({ start, end }) => [start, end]).map(escapeRegExp).join('|'),
  'gi'
);

const stripMarkers = (value: string) => value.replace(MARKER_REGEX, '').trim();

/** Splits `Title <start of description>text<end of description>` into a title and a description. */
export const parseCaption = (text: string): { title: string; description: string } => {
  const lower = text.toLowerCase();
  for (const { start, end } of MARKER_PATTERNS) {
    const startIndex = lower.indexOf(start);
    if (startIndex !== -1) {
      const endIndex = lower.indexOf(end, startIndex + start.length);
      const title = text.slice(0, startIndex);
      const description =
        endIndex !== -1 ? text.slice(startIndex + start.length, endIndex) : text.slice(startIndex + start.length);
      return { title: stripMarkers(title), description: stripMarkers(description) };
    }
  }
  return { title: '', description: stripMarkers(text) };
};

export type ParsedResponse = {
  title: string;
  /** The text to show: the revised answer when there is one, otherwise the whole description. */
  answer: string;
  /** The model's first attempt, present only when the response contains a revised answer. */
  initial: string | null;
  isRevised: boolean;
  /**
   * The model refused, said it cannot see images, or only looped. Such an answer gets no chips, is
   * never reused for an unchanged picture, and cannot be rewritten.
   */
  unusable: boolean;
};

/** How llama3.2-vision starts a refusal ("I can't help with that request.", "I can’t answer that."). */
const REFUSAL_START =
  /^[\s"'“”*]*i(?:\s+(?:can[’']?t|cannot|can\s+not|won[’']?t|am\s+unable\s+to|am\s+not\s+able\s+to)|[’']m\s+(?:unable|not\s+able)\s+to)\s+(?:help|assist|answer|fulfil|fulfill|comply|support|respond|provide\s+(?:a\s+response|an\s+answer))\b/i;
/** "I'm not capable of directly perceiving the image…", also after "I must emphasize that". */
const NOT_CAPABLE_START = /^[\s"'“”*]*(?:i\s+must\s+emphasi[sz]e\s+that\s+)?i(?:[’']m|\s+am)\s+not\s+capable\s+of\b/i;
/** Text the model adds when it mistakes a camera request for a personal one, or forgets it can see. */
const NON_ANSWER_TEXT =
  /\b(?:crisis\s+(?:hotline|text\s+line|line)|suicide\s+prevention|mental\s+health\s+professional|text-based\s+(?:ai|assistant|model)|real[-\s]time\s+video)\b/i;

/**
 * Whether the model refused instead of describing the picture. "I cannot see anything dangerous"
 * is an answer, not a refusal, and so is a caption that reports self-harm it sees.
 */
export const isRefusal = (text: string): boolean =>
  REFUSAL_START.test(text) || NOT_CAPABLE_START.test(text) || NON_ANSWER_TEXT.test(text);

/** Ends at a sentence end: ".", "!" or "?", optionally inside a closing quote or bracket. */
const UP_TO_LAST_SENTENCE = /^[\s\S]*[.!?]["'”’)\]]?(?=\s|$)/;

/**
 * Cuts a reply that ends in a loop ("In : ) In : ) …", "a a a a") back to the last full sentence
 * before the loop. What came before the loop is usually a good answer.
 */
const cutLoop = (raw: string): { text: string; looped: boolean } => {
  const loopAt = findDegeneration(raw);
  if (loopAt === -1) return { text: raw, looped: false };
  const sentences = UP_TO_LAST_SENTENCE.exec(raw.slice(0, loopAt));
  return { text: sentences ? sentences[0] : '', looped: true };
};

/**
 * Where a model starts repeating the retrieved context back ("- (2 minutes ago) A person is…",
 * or the context heading itself). Everything from there on is dropped from the answer.
 */
const ECHOED_CONTEXT_REGEX =
  /\s*(?:[-*•]\s*)?\((?:\d+\s*(?:min|mins|minute|minutes)\s+ago|just now)\)|\s*(?:context from earlier frames|earlier observations from this camera)/i;

/** Drops context the model echoed back, so it is neither shown nor retrieved again later. */
export const stripEchoedContext = (text: string): string => {
  const match = ECHOED_CONTEXT_REGEX.exec(text);
  return (match ? text.slice(0, match.index) : text).trim();
};

/** Matches "Revised Answer:", also when wrapped in markdown bold. */
const REVISION_REGEX = /\*{0,2}\s*revised\s+answer\s*\*{0,2}\s*:\s*\*{0,2}/gi;

/**
 * Separates the model's initial answer from its "Revised Answer:" (the last one wins). A loop at
 * the end is cut back to the last full sentence before it.
 */
export const parseResponse = (raw: string): ParsedResponse => {
  const { text, looped } = cutLoop(raw);
  const refused = isRefusal(text);

  let last: RegExpExecArray | null = null;
  REVISION_REGEX.lastIndex = 0;
  for (let match = REVISION_REGEX.exec(text); match; match = REVISION_REGEX.exec(text)) {
    last = match;
  }
  if (!last) {
    const { title, description } = parseCaption(text);
    const answer = stripEchoedContext(description);
    return { title, answer, initial: null, isRevised: false, unusable: refused || (looped && !answer) };
  }
  const before = parseCaption(text.slice(0, last.index));
  const after = parseCaption(text.slice(last.index + last[0].length));
  const answer = stripEchoedContext(after.description);
  return {
    title: after.title || before.title,
    answer,
    initial: stripEchoedContext(before.description) || null,
    isRevised: true,
    unusable: refused || (looped && !answer)
  };
};

/** Splits prose into sentences, keeping the closing punctuation. */
export const splitSentences = (text: string): string[] =>
  text
    .split(/(?<=[.!?])\s+(?=["'([]?[A-Z0-9])/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);

export type KeyTerm = {
  /** Chip text, e.g. "filing cabinet". */
  label: string;
  /** Last word of the label, used to match later mentions such as "the cabinet". */
  head: string;
};

const DETERMINERS = new Set([
  'a', 'an', 'the', 'this', 'that', 'these', 'those', 'his', 'her', 'their', 'its', 'my', 'your',
  'some', 'several', 'another', 'one', 'two', 'three', 'four', 'five'
]);

/** Words that end a noun phrase. */
const PHRASE_STOP = new Set([
  'with', 'on', 'in', 'near', 'of', 'is', 'are', 'was', 'were', 'be', 'been', 'that', 'which', 'who',
  'to', 'at', 'from', 'behind', 'beside', 'next', 'under', 'over', 'by', 'for', 'while', 'against',
  'into', 'onto', 'above', 'below', 'between', 'around', 'across', 'through', 'toward', 'towards',
  'holding', 'wearing', 'sitting', 'standing', 'lying', 'placed', 'appears', 'seems', 'has', 'have',
  'there', 'it', 'or', 'but', 'as', 'can', 'could', 'may', 'might', 'and', 'where', 'whose', 'than',
  // Verbs that commonly follow the subject in captions ("a tote bag lies", "the image shows").
  'shows', 'show', 'showing', 'displays', 'displaying', 'depicts', 'depicting', 'contains', 'containing',
  'features', 'featuring', 'includes', 'including', 'lies', 'sits', 'stands', 'hangs', 'hanging', 'rests',
  'resting', 'looks', 'looking', 'holds', 'leans', 'leaning', 'mounted', 'attached', 'located',
  'positioned', 'covered', 'filled', 'made', 'seen', 'visible', 'captured', 'taken'
]);

/** Heads that describe the photo itself, never a thing in it. */
const PHOTO_HEADS = new Set([
  'image', 'images', 'picture', 'photo', 'photograph', 'scene', 'frame', 'view', 'camera', 'shot',
  'close-up', 'closeup', 'snapshot', 'glimpse',
  // The camera and the request themselves, which the model sometimes mentions.
  'feed', 'footage', 'stream', 'request', 'operator'
]);

/** Nouns that end in "-ing", so they are not mistaken for a verb ending the phrase. */
const ING_NOUNS = new Set([
  'building', 'buildings', 'ceiling', 'clothing', 'painting', 'paintings', 'railing', 'ring', 'rings',
  'string', 'wing', 'thing', 'things', 'sling', 'awning', 'lighting', 'drawing', 'drawings', 'wiring',
  'packaging', 'stuffing', 'icing', 'pudding', 'earring', 'earrings', 'stocking', 'stockings'
]);

/** Heads that are only a position or quantity when they stand alone ("the back", but "a mesh back"). */
const VAGUE_HEADS = new Set([
  'background', 'foreground', 'left', 'right', 'side', 'top', 'bottom', 'front', 'back', 'middle',
  'center', 'centre', 'corner', 'distance', 'way', 'lot', 'bit', 'kind', 'sort', 'type', 'part',
  'number', 'couple', 'pair', 'variety', 'rest', 'edge', 'area', 'setting', 'space', 'moment', 'time',
  'colour', 'color', 'shade', 'tone', 'hue'
]);

/** Single words that are adjectives, so cannot be a phrase head on their own. */
const ADJECTIVE_HEADS = new Set([
  'black', 'white', 'red', 'blue', 'green', 'yellow', 'brown', 'grey', 'gray', 'orange', 'pink',
  'purple', 'silver', 'gold', 'dark', 'light', 'small', 'large', 'big', 'little', 'tall', 'short',
  'long', 'wide', 'narrow', 'old', 'new', 'young', 'bright', 'patterned', 'striped', 'other'
]);

const MAX_PHRASE_WORDS = 6;

/**
 * Brand names in the object vocabulary that are also everyday words in captions ("there is
 * nothing else", "a sharp edge", "next to", "I guess"). As chips they would mean nothing.
 */
const ORDINARY_WORD_BRANDS = new Set([
  'nothing', 'sharp', 'next', 'guess', 'boss', 'coach', 'honor', 'galaxy', 'gap', 'express', 'loft',
  'theory', 'equipment', 'weekday', 'lava', 'palm', 'cos', 'ae', 'hm', 'lee', 'poco', 'moto', 'plt', 'lg',
  'vince'
]);

const isOrdinaryWord = (word: string): boolean => {
  const lower = word.toLowerCase();
  return PHRASE_STOP.has(lower) || ORDINARY_WORD_BRANDS.has(lower);
};

/** The object vocabulary without the words that are ordinary in captions, for chips and highlights. */
export const chipVocabulary = (vocabulary: readonly string[]): string[] =>
  vocabulary.filter((word) => !isOrdinaryWord(word));

const vocabularyRegexCache = new Map<readonly string[], RegExp | null>();
const vocabularyRegex = (vocabulary: readonly string[]): RegExp | null => {
  if (!vocabularyRegexCache.has(vocabulary)) {
    const pattern = [...vocabulary].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|');
    vocabularyRegexCache.set(vocabulary, pattern ? new RegExp(`\\b(${pattern})\\b`, 'gi') : null);
  }
  return vocabularyRegexCache.get(vocabulary) ?? null;
};

/**
 * Picks the things a response talks about ("filing cabinet", "office chair", "phone") as chips.
 * Uses determiner-led noun phrases plus any words from `vocabulary` (known holdable objects).
 * Later mentions of the same thing ("the cabinet") are folded into the first chip.
 */
export const extractKeyTerms = (text: string, vocabulary: readonly string[] = [], max = 10): KeyTerm[] => {
  const candidates: Array<KeyTerm & { index: number }> = [];
  const tokenRegex = /[A-Za-z][A-Za-z'-]*|[.,;:!?()]/g;
  const tokens: Array<{ word: string; index: number }> = [];
  for (let match = tokenRegex.exec(text); match; match = tokenRegex.exec(text)) {
    tokens.push({ word: match[0], index: match.index });
  }

  for (let i = 0; i < tokens.length; i++) {
    if (!DETERMINERS.has(tokens[i].word.toLowerCase())) continue;
    const words: string[] = [];
    for (let j = i + 1; j < tokens.length && words.length < MAX_PHRASE_WORDS; j++) {
      const lower = tokens[j].word.toLowerCase();
      if (!/^[a-z]/.test(lower) || DETERMINERS.has(lower)) break;
      if (lower === 'and') {
        // "black and white wall" keeps going; "a cup and a phone" stops at the next determiner.
        const next = tokens[j + 1]?.word.toLowerCase();
        if (!next || !/^[a-z]/.test(next) || DETERMINERS.has(next) || PHRASE_STOP.has(next)) break;
        words.push(lower);
        continue;
      }
      if (PHRASE_STOP.has(lower)) break;
      if (words.length > 0 && lower.endsWith('ing') && !ING_NOUNS.has(lower)) {
        // "a person working on…" stops at the verb; "a filing cabinet" keeps the modifier.
        const next = tokens[j + 1]?.word.toLowerCase();
        if (!next || !/^[a-z]/.test(next) || PHRASE_STOP.has(next) || DETERMINERS.has(next)) break;
      }
      words.push(lower);
    }
    const lastAnd = words.lastIndexOf('and');
    const phrase = lastAnd === -1 ? words : words.slice(lastAnd + 1);
    if (phrase.length === 0) continue;
    const head = phrase[phrase.length - 1];
    if (PHOTO_HEADS.has(head) || ADJECTIVE_HEADS.has(head) || head.length < 3) continue;
    const labelWords = phrase.slice(-2);
    if (labelWords.length === 2 && ADJECTIVE_HEADS.has(labelWords[0])) labelWords.shift();
    if (labelWords.length === 1 && VAGUE_HEADS.has(head)) continue;
    candidates.push({ label: labelWords.join(' '), head, index: tokens[i].index });
  }

  const vocabRegex = vocabularyRegex(vocabulary);
  if (vocabRegex) {
    vocabRegex.lastIndex = 0;
    for (let match = vocabRegex.exec(text); match; match = vocabRegex.exec(text)) {
      const label = match[0].toLowerCase();
      // Vocabulary entries that double as ordinary words ("next" in "next to") are not objects here.
      if (isOrdinaryWord(label)) continue;
      candidates.push({ label, head: label.split(/\s+/).pop() ?? label, index: match.index });
    }
  }

  candidates.sort((a, b) => a.index - b.index);
  const result: KeyTerm[] = [];
  for (const candidate of candidates) {
    const sameThing = result.findIndex(
      (term) => term.head === candidate.head || term.label === candidate.label
    );
    if (sameThing === -1) {
      result.push({ label: candidate.label, head: candidate.head });
    } else if (candidate.label.length > result[sameThing].label.length && candidate.label.endsWith(result[sameThing].label)) {
      // "cabinet" first, "filing cabinet" later: keep the more specific label.
      result[sameThing] = { label: candidate.label, head: candidate.head };
    }
    if (result.length >= max) break;
  }
  return result;
};

/** Regex matching a term's full label or its head noun (with a simple plural). */
export const termRegex = (term: KeyTerm): RegExp => {
  const parts = [...new Set([term.label, term.head])].sort((a, b) => b.length - a.length).map(escapeRegExp);
  return new RegExp(`\\b(?:${parts.join('|')})(?:e?s)?\\b`, 'gi');
};

export const sentenceMentions = (sentence: string, term: KeyTerm): boolean => {
  const regex = termRegex(term);
  return regex.test(sentence);
};
