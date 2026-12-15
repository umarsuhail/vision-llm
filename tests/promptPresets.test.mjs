import test from 'node:test';
import assert from 'node:assert/strict';
import { PROMPT_PRESETS } from '../lib/promptPresets.ts';
import { BUILT_IN_DEFAULT_PROMPT, MAX_DEFAULT_PROMPT_LENGTH, cleanDefaultPrompt } from '../lib/settings.ts';
import { isQuestion } from '../lib/rag.ts';

test('the presets cover the requested analyses, after the general description', () => {
  assert.deepEqual(
    PROMPT_PRESETS.map((p) => p.label),
    ['General', 'Objects held', 'Branded items', 'Eyewear', 'Hand gestures', 'Wearing white']
  );
  assert.equal(PROMPT_PRESETS[0].prompt, BUILT_IN_DEFAULT_PROMPT);
});

test('every preset is a valid default prompt, kept as is when saved', () => {
  for (const preset of PROMPT_PRESETS) {
    assert.ok(preset.prompt.length <= MAX_DEFAULT_PROMPT_LENGTH, preset.label);
    assert.equal(cleanDefaultPrompt(preset.prompt), preset.prompt, preset.label);
  }
});

test('presets about a person first ask whether a person is visible (the model invented one otherwise)', () => {
  for (const label of ['Objects held', 'Eyewear', 'Hand gestures', 'Wearing white']) {
    const preset = PROMPT_PRESETS.find((p) => p.label === label);
    assert.match(preset.prompt, /^First check whether a person is visible/, label);
  }
});

test('presets are requests, not questions, so earlier captions are not mixed in', () => {
  for (const preset of PROMPT_PRESETS) assert.equal(isQuestion(preset.prompt), false, preset.label);
});
