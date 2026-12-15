/**
 * Related choices offered when a chip is tapped: what to find out about the thing it names.
 * A person gets choices about people (each person, clothing, mood, appearance, apparent age and
 * gender, hands); anything else gets choices about objects. The chosen question then runs with the
 * chip action (a new caption, or a section added under the current one).
 *
 * Questions are open "Describe…" requests: the small local models answer those, while yes/no
 * questions often come back empty.
 */

export type ChipCategory = 'person' | 'object';

export type ChipChoice = {
  id: string;
  /** Button text, and the section name when the answer is added under a caption. */
  label: string;
  /** The question; `{term}` becomes the chip's word. */
  template: string;
};

/** Words that name people (chips are lower-case nouns from the caption, or pronouns like "she"). */
const PERSON_WORDS = new Set([
  'person', 'persons', 'people', 'man', 'men', 'woman', 'women', 'boy', 'boys', 'girl', 'girls', 'child',
  'children', 'kid', 'kids', 'guy', 'guys', 'lady', 'ladies', 'gentleman', 'individual', 'individuals',
  'someone', 'somebody', 'worker', 'workers', 'employee', 'employees', 'colleague', 'colleagues', 'staff',
  'customer', 'customers', 'student', 'students', 'officer', 'visitor', 'visitors', 'he', 'she', 'they',
  'him', 'her', 'them', 'figure', 'figures', 'user', 'operator'
]);
const PRONOUNS = new Set(['he', 'she', 'they', 'him', 'her', 'them', 'someone', 'somebody']);

export const PERSON_CHOICES: readonly ChipChoice[] = [
  // Found all three people in an office scene, where "Describe each person…" stopped at one.
  { id: 'each', label: 'Each person', template: 'List the people in the image. For each person, describe their clothing and what they are doing.' },
  { id: 'clothing', label: 'Clothing', template: 'Describe what the {term} is wearing: each item of clothing, its colour and its style.' },
  { id: 'mood', label: 'Mood & body language', template: "Describe the {term}'s facial expression, posture and body language, and the mood they seem to be in." },
  { id: 'appearance', label: 'Overall appearance', template: 'Describe the overall appearance of the {term}: hair, build, clothing and anything that stands out.' },
  // "Describe the apparent age range…" came back garbled ("urnage") for a man; this wording did not.
  { id: 'age-gender', label: 'Apparent age & gender', template: 'Describe how old the {term} looks and whether they appear to be a man or a woman.' },
  { id: 'hands', label: 'Hands & activity', template: 'Describe what the {term} is doing with their hands and anything they are holding.' }
];

/**
 * Moondream answers nothing at all to many wordings, so each starts with "Look closely at the X."
 * (it stays on the object) and asks for things to describe. Tried on 5 objects in 2 photos, the
 * earlier wordings came back empty 3–5 times out of 5 for writing, and 1–2 for use and condition;
 * these came back empty at most once.
 */
export const OBJECT_CHOICES: readonly ChipChoice[] = [
  { id: 'look', label: 'Close look', template: 'Look closely at the {term}. Describe its colour, shape, material, any writing on it, and where it is.' },
  // "…and say if there is none" gets "There is no label… on the chair." instead of no answer.
  { id: 'writing', label: 'Writing & brand', template: 'Look closely at the {term}. Describe any label, sticker, logo or printed text on it, and say if there is none.' },
  { id: 'use', label: 'Who is using it', template: 'Look closely at the {term}. Describe the people near it and what they are doing.' },
  { id: 'condition', label: 'Condition', template: 'Look closely at the {term}. Describe whether it looks new or old, clean or dirty, and any damage.' }
];

/** Whether a chip names a person ("woman", "people", "she"). */
export const categoryOf = (term: string): ChipCategory => {
  const words = term.toLowerCase().trim().split(/\s+/);
  return words.some((word) => PERSON_WORDS.has(word)) ? 'person' : 'object';
};

/** The choices offered for a chip. */
export const choicesFor = (term: string): readonly ChipChoice[] =>
  categoryOf(term) === 'person' ? PERSON_CHOICES : OBJECT_CHOICES;

/** The chip's word as used in a question: a pronoun ("she") becomes "person". */
const subject = (term: string) => {
  const lower = term.toLowerCase().trim();
  return PRONOUNS.has(lower) ? 'person' : lower;
};

/** The question for a choice about a chip. */
export const choicePrompt = (choice: ChipChoice, term: string): string => choice.template.replaceAll('{term}', subject(term));

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ALL_CHOICES = [...PERSON_CHOICES, ...OBJECT_CHOICES];
const CHOICE_PATTERNS = ALL_CHOICES.map((choice) => ({
  choice,
  pattern: new RegExp(`^${escapeRegExp(choice.template).replace(/\\\{term\\\}|\{term\}/g, '(.+?)')}$`, 'i')
}));

/** Which choice (and chip word) a prompt came from, for history titles; null for other prompts. */
export const matchChoicePrompt = (prompt: string): { choice: ChipChoice; term: string | null } | null => {
  const text = prompt.trim();
  for (const { choice, pattern } of CHOICE_PATTERNS) {
    const match = pattern.exec(text);
    if (match) return { choice, term: match[1] ?? null };
  }
  return null;
};

/** What tapping a chip and picking a choice sends, and how the answer is filed under a caption. */
export type ChipAsk = {
  /** The chip's word. */
  term: string;
  choiceId: string;
  choiceLabel: string;
  /** The question sent to the model. */
  prompt: string;
  /** The section's name when the answer is added under the caption ("Woman – Clothing"). */
  sectionLabel: string;
  /** Keep every new sentence of the answer: answers about people are about them throughout. */
  keepAll: boolean;
};

const capitaliseFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const chipAsk = (term: string, choice: ChipChoice): ChipAsk => {
  const name = capitaliseFirst(term.trim());
  return {
    term,
    choiceId: choice.id,
    choiceLabel: choice.label,
    prompt: choicePrompt(choice, term),
    sectionLabel: choice.id === 'each' ? choice.label : choice.id === 'look' ? name : `${name} – ${choice.label}`,
    keepAll: categoryOf(term) === 'person'
  };
};
