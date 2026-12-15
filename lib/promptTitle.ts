/**
 * Short titles for prompts in the history and on the caption card, so the part that matters
 * ("laptop", "hands or gestures", "Eyewear") is what you see first, instead of the full sentence.
 */
import { PROMPT_PRESETS } from './promptPresets.ts';
import { matchChoicePrompt } from './chipTopics.ts';

export type PromptTitle = {
  /** object: a chip question about one thing; focus: "…, focusing on X"; preset; custom: typed by hand. */
  kind: 'object' | 'focus' | 'preset' | 'custom';
  /** Shown before the title in a quieter style: "About", or the related choice ("Clothing ·"). */
  lead: string | null;
  /** The title to show. */
  label: string;
  /** The object or topic to highlight (in the title and in that prompt's captions), if any. */
  highlight: string | null;
};

/** "Describe the X: what it is, where it is, and what is happening with it." (askAboutPrompt). */
const ASK_ABOUT = /^describe the (.+?): what it is, where it is, and what is happening with it\.?$/i;
/** "Describe this image in detail, focusing on any visible hands or gestures." */
const FOCUSING_ON = /focusing on (?:any )?(?:visible )?(.+?)\.?$/i;
const MAX_LABEL = 60;

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function describePrompt(prompt: string): PromptTitle {
  const text = prompt.trim();
  const about = ASK_ABOUT.exec(text);
  if (about) return { kind: 'object', lead: 'About', label: capitalise(about[1]), highlight: about[1] };

  // A related choice picked after tapping a chip ("Clothing" for "woman", "Each person").
  const choice = matchChoicePrompt(text);
  if (choice) {
    return choice.term
      ? { kind: 'object', lead: `${choice.choice.label} ·`, label: capitalise(choice.term), highlight: choice.term }
      : { kind: 'object', lead: null, label: choice.choice.label, highlight: 'people or person' };
  }

  // The first preset is the built-in "General" prompt, which is better titled by its focus below.
  const preset = PROMPT_PRESETS.slice(1).find((p) => p.prompt === text);
  if (preset) return { kind: 'preset', lead: null, label: preset.label, highlight: null };

  const focus = FOCUSING_ON.exec(text);
  if (focus) return { kind: 'focus', lead: null, label: capitalise(focus[1]), highlight: focus[1] };

  const label = text.length <= MAX_LABEL ? text : `${text.slice(0, MAX_LABEL - 1).replace(/\s+\S*$/, '')}…`;
  return { kind: 'custom', lead: null, label, highlight: null };
}

/** Words that are never what a prompt is about. */
const NOT_THE_THING = new Set(['the', 'a', 'an', 'any', 'visible', 'in', 'on', 'of', 'it', 'them', 'this', 'that', 'there', 'here']);

/**
 * The things to mark in captions for a prompt's highlight: "hands or gestures" -> hands, gestures.
 * Each comes with its head noun, so "the people in it" still marks "people".
 */
export function highlightTerms(highlight: string | null): Array<{ label: string; head: string }> {
  if (!highlight) return [];
  return highlight
    .toLowerCase()
    .split(/\s*,\s*|\s+(?:or|and)\s+/)
    .map((part) => part.trim().replace(/^(?:the|a|an|any)\s+/, ''))
    .filter(Boolean)
    .map((label) => {
      const words = label.split(/\s+/).filter((word) => !NOT_THE_THING.has(word));
      return { label, head: words.pop() ?? label };
    });
}
