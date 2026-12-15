/**
 * Pinned responses: "watch for this again".
 *
 * Any response in Prompt History can be pinned. Each new caption is compared with every pin by the
 * words the model wrote, and a caption that shares enough of a pin's distinctive words (red jacket,
 * black bag, not man or desk) is listed under that pin. Pins are also the first earlier captions a
 * question gets as context (see lib/rag.ts). Pins are kept in this browser across reloads; the
 * matches last for the session, like the rest of the history.
 *
 * Matching is by words only, never by faces: it can say "a man in a red jacket, like the pinned
 * one", not "the same man". The small models also invent people, so a match is a hint, not proof.
 */
import { parseResponse, splitSentences } from './captionText.ts';
import { tokenize } from './rag.ts';
import type { ContextDoc } from './rag.ts';

export type Pin = {
  id: string;
  /** The prompt the response was made for. */
  prompt: string;
  /** The response as it is in the history. */
  text: string;
  /** When the response was made. */
  time: number;
  pinnedAt: number;
};

/** A later caption that looks like a pin. */
export type PinMatch = {
  pinId: string;
  prompt: string;
  text: string;
  time: number;
  /** The shared words, as the new caption wrote them. */
  matched: string[];
};

/** Later captions kept per pin; the oldest are dropped first. */
export const MAX_MATCHES_PER_PIN = 50;

const STORAGE_KEY = 'vision-llm.pins.v1';

/**
 * Words in almost every caption that say nothing about what to watch for. Stems, as tokenize()
 * gives them ("sits" -> "sit", "glasses" -> "glasse").
 */
const EVERYDAY = new Set([
  'man', 'men', 'woman', 'women', 'person', 'people', 'someone', 'somebody', 'guy', 'lady', 'individual',
  'wearing', 'wear', 'sitting', 'sit', 'seated', 'standing', 'stand', 'holding', 'hold', 'looking', 'look',
  'walking', 'walk', 'room', 'area', 'background', 'foreground', 'front', 'behind', 'side', 'left', 'right',
  'near', 'next', 'top', 'bottom', 'middle', 'center', 'scene', 'camera', 'view', 'office', 'space',
  'appear', 'desk', 'table', 'wall', 'floor', 'ceiling', 'chair', 'hand', 'face', 'head', 'body', 'his',
  'her', 'other', 'another', 'each', 'while', 'over', 'under', 'onto', 'upon', 'around', 'located',
  'positioned', 'placed', 'seen', 'shown', 'well', 'light', 'color', 'colored', 'small', 'large', 'big'
]);

/** Fewer captions than this say too little about which words are common in the session. */
const MIN_CAPTIONS_FOR_COMMON = 5;
/** A word in more than this share of the session's captions does not tell scenes apart. */
const COMMON_SHARE = 0.4;

export const pinKey = (prompt: string, text: string) => `${prompt}\u0000${text}`;

const answerOf = (text: string) => parseResponse(text).answer;

/** The pin's name in its group header: the first sentence of the answer, shortened. */
export function pinTitle(text: string, max = 70): string {
  const answer = answerOf(text).replace(/\s+/g, ' ').trim();
  const first = splitSentences(answer)[0] ?? answer;
  return first.length <= max ? first : `${first.slice(0, max - 1).trimEnd()}…`;
}

/** Words used in so many of this session's captions that sharing them means nothing. */
export function commonTerms(answers: readonly string[]): Set<string> {
  const common = new Set<string>();
  if (answers.length < MIN_CAPTIONS_FOR_COMMON) return common;
  const frequency = new Map<string, number>();
  for (const answer of answers) {
    for (const term of new Set(tokenize(answer))) frequency.set(term, (frequency.get(term) ?? 0) + 1);
  }
  for (const [term, count] of frequency) {
    if (count / answers.length > COMMON_SHARE) common.add(term);
  }
  return common;
}

/** The words of `text` worth matching on, in order, with how the text spelled each one. */
function distinctiveTerms(text: string, common: ReadonlySet<string>): Map<string, string> {
  const terms = new Map<string, string>();
  for (const word of text.match(/[A-Za-z0-9]+/g) ?? []) {
    const [term] = tokenize(word);
    if (!term || EVERYDAY.has(term) || common.has(term) || terms.has(term)) continue;
    terms.set(term, word.toLowerCase());
  }
  return terms;
}

/** How many of a pin's distinctive words a caption must share: at least 2, at most 4. */
const requiredShared = (pinTerms: number) => Math.min(4, Math.max(2, Math.ceil(pinTerms * 0.25)));

/** The pins a new caption looks like, with the words it shares with each. */
export function matchPins(
  text: string,
  prompt: string,
  pins: readonly Pin[],
  common: ReadonlySet<string>
): Array<{ pinId: string; matched: string[] }> {
  if (pins.length === 0) return [];
  const captionTerms = distinctiveTerms(answerOf(text), common);
  if (captionTerms.size === 0) return [];
  const found: Array<{ pinId: string; matched: string[] }> = [];
  for (const pin of pins) {
    if (pin.prompt === prompt && pin.text === text) continue;
    const pinTerms = distinctiveTerms(answerOf(pin.text), common);
    const matched = [...pinTerms.keys()].filter((term) => captionTerms.has(term)).map((term) => captionTerms.get(term)!);
    if (matched.length >= requiredShared(pinTerms.size)) found.push({ pinId: pin.id, matched });
  }
  return found;
}

/**
 * Adds a match, newest first. The same caption matching the same pin again (an unchanged scene
 * is captioned again) is not added twice. Returns `matches` itself when nothing changes.
 */
export function addMatch(matches: readonly PinMatch[], match: PinMatch, maxPerPin = MAX_MATCHES_PER_PIN): PinMatch[] {
  const newestForPin = matches.find((other) => other.pinId === match.pinId);
  if (newestForPin && newestForPin.text === match.text && newestForPin.prompt === match.prompt) {
    return matches as PinMatch[];
  }
  let kept = 0;
  return [match, ...matches].filter((other) => other.pinId !== match.pinId || ++kept <= maxPerPin);
}

/** Pins the response, or unpins it when it is pinned already. Newest pin first. */
export function togglePin(pins: readonly Pin[], item: { prompt: string; text: string; time: number }, now: number): Pin[] {
  if (pins.some((pin) => pin.prompt === item.prompt && pin.text === item.text)) {
    return pins.filter((pin) => !(pin.prompt === item.prompt && pin.text === item.text));
  }
  const id = `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return [{ id, prompt: item.prompt, text: item.text, time: item.time, pinnedAt: now }, ...pins];
}

/** Unpins one pin, and forgets what matched it. */
export function removePin(pins: readonly Pin[], matches: readonly PinMatch[], id: string) {
  return {
    pins: pins.filter((pin) => pin.id !== id),
    matches: matches.filter((match) => match.pinId !== id)
  };
}

/** A pinned caption got detail added under it ("Add detail" chip): the pin follows the new text. */
export function replacePinText(pins: Pin[], prompt: string, oldText: string, newText: string): Pin[] {
  if (!pins.some((pin) => pin.prompt === prompt && pin.text === oldText)) return pins;
  return pins.map((pin) => (pin.prompt === prompt && pin.text === oldText ? { ...pin, text: newText } : pin));
}

/**
 * Pinned answers as context documents for a question. Pins made for the same prompt are left out,
 * as with the rest of the history: the model would copy its own earlier answer.
 */
export const pinContextDocs = (pins: readonly Pin[], excludePrompt: string): ContextDoc[] =>
  pins
    .filter((pin) => pin.prompt !== excludePrompt)
    .map((pin) => ({ text: answerOf(pin.text), prompt: pin.prompt, time: pin.time }));

const isPin = (value: unknown): value is Pin => {
  if (!value || typeof value !== 'object') return false;
  const pin = value as Record<string, unknown>;
  return (
    typeof pin.id === 'string' &&
    typeof pin.prompt === 'string' &&
    typeof pin.text === 'string' &&
    typeof pin.time === 'number' &&
    typeof pin.pinnedAt === 'number'
  );
};

/** Reads saved pins, ignoring anything that is not a pin. */
export function parsePins(raw: string | null): Pin[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isPin).map(({ id, prompt, text, time, pinnedAt }) => ({ id, prompt, text, time, pinnedAt }));
  } catch {
    return [];
  }
}

export function loadPins(): Pin[] {
  try {
    return parsePins(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return [];
  }
}

export function savePins(pins: readonly Pin[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(pins));
  } catch {
    // Private window or full storage: pins last for this visit only.
  }
}
