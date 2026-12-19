/**
 * Free, local text analysis for captions: marks words by kind (risky, reminder, important, found)
 * with built-in word rules, so the answer can show them in colour. No model, no download, no
 * network; pure functions, so they are unit tested.
 */

export type MarkKind = 'risky' | 'reminder' | 'important' | 'found';

export type TextSegment = { text: string; kind: MarkKind | null };

/** Every kind, in priority order: where two marks overlap, the earlier kind wins. */
export const MARK_KINDS: readonly MarkKind[] = ['risky', 'reminder', 'important', 'found'];

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whole words only: "cup" is not marked inside "cupboard", nor "fire" inside "fire-resistant". */
const wordsRegex = (sources: readonly string[], flags = 'gi'): RegExp =>
  new RegExp(`(?<![\\w-])(?:${sources.join('|')})(?![\\w-])`, flags);

// Capitalised, so "he may 5 times" is not a date.
const MONTH = '(?:January|February|March|April|May|June|July|August|September|October|November|December)';
const DAY_NUMBER = '\\d{1,2}(?:st|nd|rd|th)?';

/** Each kind's rules; a kind can need more than one regex (dates are case-sensitive). */
const RULES: Record<Exclude<MarkKind, 'found'>, RegExp[]> = {
  // Hazards: things that can hurt someone or damage something.
  risky: [wordsRegex([
    'sharp\\s+(?:knife|knives|blades?|edges?|objects?|tools?)',
    '(?:broken|shattered)\\s+glass',
    '(?:wet|slippery)\\s+floors?',
    '(?:exposed|live|frayed)\\s+(?:wires?|cables?|cords?)',
    'open\\s+flames?',
    'hot\\s+(?:stove|pan|oil|iron)',
    'boiling\\s+water',
    'knife',
    'knives',
    'blades?(?!\\s+of\\s+grass)',
    'razors?',
    'scissors',
    // Tools and toys called guns are not weapons.
    '(?<!(?:toy|water|glue|staple|nail|heat|spray|paint)\\s+)guns?',
    'pistols?',
    'rifles?',
    'weapons?',
    // A fire extinguisher, exit or alarm is safety equipment, not a fire.
    'fire(?!\\s+(?:extinguishers?|exits?|alarms?|hydrants?|doors?|escapes?|trucks?|engines?|stations?|pits?|places?|hoses?|fighters?|drills?))',
    'flames?',
    'smoke(?!\\s+(?:detectors?|alarms?))',
    'smoking',
    'burning(?!\\s+(?:candles?|incense))',
    'blood(?!\\s+(?:oranges?|pressure))',
    'bleeding',
    'injur(?:y|ies|ed)',
    'wounds?',
    'hazards?',
    'hazardous',
    'danger',
    'dangerous',
    'toxic',
    'poison(?:ous)?',
    '(?<!pine\\s+)needles?',
    'syringes?',
    'spill(?:s|ed)?',
    'unsafe',
    'explosives?'
  ])],
  // Times, dates and things to do later.
  reminder: [
    wordsRegex([
      "don[’']?t\\s+forget",
      'do\\s+not\\s+forget',
      // Not a bare "remember" or "today": captions say "I remember seeing…", "the weather today".
      'remember\\s+to',
      'reminders?',
      'deadlines?',
      'due\\s+(?:on|by|date|today|tomorrow)',
      'appointments?',
      'meetings?(?!\\s+(?:rooms?|tables?|areas?|spaces?))',
      'expir(?:es|ed|y\\s+date|ation\\s+date)',
      'scheduled',
      'calendar',
      'sticky\\s+notes?',
      'to-?do(?:\\s+list)?',
      'tomorrow',
      '(?:mon|tues|wednes|thurs|fri|satur|sun)day',
      // Clock times: "3:30", "3:30 PM", "10 am", "10 a.m." (both dots, or none).
      '\\d{1,2}:\\d{2}(?:\\s?(?:[ap]\\.m\\.|[ap]m(?![\\w-])))?',
      '\\d{1,2}\\s?(?:[ap]\\.m\\.|[ap]m)',
      // Full dates only, so a fraction like "3/4" is not one.
      '\\d{1,2}/\\d{1,2}/\\d{2,4}',
      '\\d{4}-\\d{2}-\\d{2}'
    ]),
    wordsRegex([`${MONTH}\\s+${DAY_NUMBER}`, `${DAY_NUMBER}\\s+${MONTH}`], 'g')
  ],
  // Warnings, signs and emphasis.
  important: [wordsRegex([
    'important',
    'warnings?',
    'caution',
    'urgent(?:ly)?',
    '(?<!at\\s+)attention',
    'critical',
    'fragile',
    'emergency(?:\\s+exit)?(?:\\s+sign)?',
    '(?:exit|stop)\\s+sign',
    'do\\s+not\\s+(?:enter|touch|use|open|disturb|block|cross|lean)',
    'must\\s+not',
    'keep\\s+out',
    'no\\s+(?:entry|smoking|parking|access)'
  ])]
};

/** A hazard right after "no", "not", "nothing", "can't"… in the same clause is said to be absent. */
const NEGATION = /\b(?:no|not|nothing|none|without|never|cannot)\b|n[’']t\b/i;
/** A clause ends at a sentence mark or "but"; a comma does not end it ("no hazards, knives, or…"). */
const CLAUSE_BREAK = /[.;:!?]|\bbut\b/i;
const NEGATION_REACH = 6;

const isNegated = (text: string, start: number): boolean => {
  const clause = text.slice(0, start).split(CLAUSE_BREAK).pop() ?? '';
  const words = clause.trim().split(/\s+/).slice(-NEGATION_REACH).join(' ');
  return NEGATION.test(words);
};

const vocabularyRegexCache = new Map<readonly string[], RegExp | null>();
const vocabularyRegex = (vocabulary: readonly string[]): RegExp | null => {
  if (!vocabularyRegexCache.has(vocabulary)) {
    // An empty entry would match empty text everywhere and never advance.
    const sources = vocabulary
      .filter((word) => word.trim())
      .sort((a, b) => b.length - a.length)
      .map(escapeRegExp);
    vocabularyRegexCache.set(vocabulary, sources.length ? wordsRegex(sources) : null);
  }
  return vocabularyRegexCache.get(vocabulary) ?? null;
};

type Mark = { start: number; end: number; kind: MarkKind };

export type MarkOptions = {
  /** The kinds to mark; default all. With only "found", known objects are marked as they always were. */
  kinds?: readonly MarkKind[];
};

const findMarks = (text: string, vocabulary: readonly string[], kinds: readonly MarkKind[]): Mark[] => {
  const marks: Mark[] = [];
  const overlaps = (start: number, end: number) => marks.some((mark) => start < mark.end && end > mark.start);
  for (const kind of MARK_KINDS) {
    if (!kinds.includes(kind)) continue;
    const found = kind === 'found' ? vocabularyRegex(vocabulary) : null;
    const regexes = kind === 'found' ? (found ? [found] : []) : RULES[kind];
    const candidates: Array<{ start: number; end: number }> = [];
    for (const regex of regexes) {
      regex.lastIndex = 0;
      for (let match = regex.exec(text); match; match = regex.exec(text)) {
        const start = match.index;
        if (kind === 'risky' && isNegated(text, start)) continue;
        candidates.push({ start, end: start + match[0].length });
      }
    }
    // Earliest first; at the same place, the longer match.
    candidates.sort((a, b) => a.start - b.start || b.end - a.end);
    for (const { start, end } of candidates) {
      if (!overlaps(start, end)) marks.push({ start, end, kind });
    }
  }
  return marks.sort((a, b) => a.start - b.start);
};

/**
 * Splits `text` into plain and marked pieces that join back to `text`. `vocabulary` is the list of
 * known objects, marked as found.
 */
export const markText = (
  text: string,
  vocabulary: readonly string[] = [],
  { kinds = MARK_KINDS }: MarkOptions = {}
): TextSegment[] => {
  const segments: TextSegment[] = [];
  let at = 0;
  for (const mark of findMarks(text, vocabulary, kinds)) {
    if (mark.start > at) segments.push({ text: text.slice(at, mark.start), kind: null });
    segments.push({ text: text.slice(mark.start, mark.end), kind: mark.kind });
    at = mark.end;
  }
  if (at < text.length) segments.push({ text: text.slice(at), kind: null });
  return segments;
};

/** The kinds marked in `text`, in priority order, for the legend under an answer. */
export const markKinds = (
  text: string,
  vocabulary: readonly string[] = [],
  { kinds = MARK_KINDS }: MarkOptions = {}
): MarkKind[] => {
  const present = new Set(findMarks(text, vocabulary, kinds).map((mark) => mark.kind));
  return MARK_KINDS.filter((kind) => present.has(kind));
};
