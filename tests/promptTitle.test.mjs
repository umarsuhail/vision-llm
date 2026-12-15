import test from 'node:test';
import assert from 'node:assert/strict';
import { describePrompt } from '../lib/promptTitle.ts';
import { askAboutPrompt } from '../lib/chipPrompts.ts';
import { PROMPT_PRESETS } from '../lib/promptPresets.ts';
import { BUILT_IN_DEFAULT_PROMPT } from '../lib/settings.ts';

test('a chip question is titled by its object (the underlined words in the screenshot)', () => {
  assert.deepEqual(describePrompt(askAboutPrompt('laptop')), { kind: 'object', lead: 'About', label: 'Laptop', highlight: 'laptop' });
  assert.deepEqual(describePrompt(askAboutPrompt('right side')), { kind: 'object', lead: 'About', label: 'Right side', highlight: 'right side' });
});

test('a "focusing on" prompt is titled by its focus', () => {
  assert.deepEqual(describePrompt(BUILT_IN_DEFAULT_PROMPT), { kind: 'focus', lead: null, label: 'Hands or gestures', highlight: 'hands or gestures' });
  assert.deepEqual(describePrompt('Describe the room, focusing on the people in it.'), {
    kind: 'focus',
    lead: null,
    label: 'The people in it',
    highlight: 'the people in it'
  });
});

test('a preset is titled by its name', () => {
  for (const preset of PROMPT_PRESETS.slice(1)) {
    assert.deepEqual(describePrompt(preset.prompt), { kind: 'preset', lead: null, label: preset.label, highlight: null }, preset.label);
  }
});

test('anything else keeps its own words, shortened when long', () => {
  assert.deepEqual(describePrompt('Is anyone holding a phone?'), { kind: 'custom', lead: null, label: 'Is anyone holding a phone?', highlight: null });
  const long = describePrompt('Look at the whole office and tell me everything that people are doing at their desks right now, in order.');
  assert.equal(long.kind, 'custom');
  assert.ok(long.label.length <= 60, long.label);
  assert.ok(long.label.endsWith('…'));
});

test('a highlight is split into the things to mark in captions', async () => {
  const { highlightTerms } = await import('../lib/promptTitle.ts');
  assert.deepEqual(highlightTerms('hands or gestures'), [
    { label: 'hands', head: 'hands' },
    { label: 'gestures', head: 'gestures' }
  ]);
  assert.deepEqual(highlightTerms('laptop'), [{ label: 'laptop', head: 'laptop' }]);
  assert.deepEqual(highlightTerms('the people in it'), [{ label: 'people in it', head: 'people' }]);
  assert.deepEqual(highlightTerms('cups, bags and phones'), [
    { label: 'cups', head: 'cups' },
    { label: 'bags', head: 'bags' },
    { label: 'phones', head: 'phones' }
  ]);
  assert.deepEqual(highlightTerms(null), []);
});

test('a related-choice question is titled by the choice and its chip', async () => {
  const { PERSON_CHOICES, choicePrompt } = await import('../lib/chipTopics.ts');
  const clothing = PERSON_CHOICES.find((c) => c.id === 'clothing');
  assert.deepEqual(describePrompt(choicePrompt(clothing, 'woman')), { kind: 'object', lead: 'Clothing ·', label: 'Woman', highlight: 'woman' });
  const each = PERSON_CHOICES.find((c) => c.id === 'each');
  assert.deepEqual(describePrompt(choicePrompt(each, 'man')), { kind: 'object', lead: null, label: 'Each person', highlight: 'people or person' });
});
