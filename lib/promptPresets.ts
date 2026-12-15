/**
 * Ready-made default prompts, offered as one-click buttons in Settings. Each asks for one kind of
 * detail and says what to answer when it is not there, so the model reports "none" instead of
 * guessing. The ones about a person first ask whether a person is visible at all: without that,
 * llama3.2-vision invented a person holding a cup and wearing a white shirt in an empty scene. Worded as plain requests (no "?"), so earlier captions are not mixed in (lib/rag.ts).
 */
import { BUILT_IN_DEFAULT_PROMPT } from './settings.ts';

export type PromptPreset = { label: string; prompt: string };

export const PROMPT_PRESETS: readonly PromptPreset[] = [
  { label: 'General', prompt: BUILT_IN_DEFAULT_PROMPT },
  {
    label: 'Objects held',
    prompt:
      'First check whether a person is visible. If no person is visible, answer only: No person is visible. Otherwise, describe anything the person is holding: what each object is, which hand holds it, and what they are doing with it. If their hands are empty, say that their hands are empty.'
  },
  {
    label: 'Branded items',
    prompt:
      'List every brand name, logo or printed text visible on clothing, bags, cups, boxes, devices or other objects, and say where each one is. If none is visible, say that no branding is visible.'
  },
  {
    label: 'Eyewear',
    prompt:
      'First check whether a person is visible. If no person is visible, answer only: No person is visible. Otherwise, describe any glasses, sunglasses or other eyewear they are wearing: the type, the colour and the frame. If they wear none, say that no eyewear is visible.'
  },
  {
    label: 'Hand gestures',
    prompt:
      'First check whether a person is visible. If no person is visible, answer only: No person is visible. Otherwise, describe the gestures they make with their hands: the hand shape, which hand, and what the gesture most likely means. If no hands are visible, say that no hands are visible.'
  },
  {
    label: 'Wearing white',
    prompt:
      'First check whether a person is visible. If no person is visible, answer only: No person is visible. Otherwise, list each white item they are wearing, such as clothing, shoes, a hat or accessories, and where it is on the body. If they wear nothing white, say that nothing white is worn.'
  }
];
