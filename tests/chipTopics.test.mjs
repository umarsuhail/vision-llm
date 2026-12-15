import test from 'node:test';
import assert from 'node:assert/strict';
import { OBJECT_CHOICES, PERSON_CHOICES, categoryOf, choicePrompt, choicesFor, matchChoicePrompt } from '../lib/chipTopics.ts';
import { isQuestion } from '../lib/rag.ts';

test('chips that name people get the people choices', () => {
  for (const term of ['person', 'people', 'woman', 'young man', 'she', 'office worker']) assert.equal(categoryOf(term), 'person', term);
  for (const term of ['coffee cup', 'laptop', 'scarf', 'right side', 'manhole']) assert.equal(categoryOf(term), 'object', term);
  assert.deepEqual(
    choicesFor('woman').map((c) => c.label),
    ['Each person', 'Clothing', 'Mood & body language', 'Overall appearance', 'Apparent age & gender', 'Hands & activity']
  );
  assert.deepEqual(choicesFor('laptop').map((c) => c.label), ['Close look', 'Writing & brand', 'Who is using it', 'Condition']);
});

test('a choice becomes a question about the chip, with pronouns turned into "person"', () => {
  const clothing = PERSON_CHOICES.find((c) => c.id === 'clothing');
  assert.equal(choicePrompt(clothing, 'Woman'), 'Describe what the woman is wearing: each item of clothing, its colour and its style.');
  assert.equal(choicePrompt(clothing, 'she'), 'Describe what the person is wearing: each item of clothing, its colour and its style.');
});

test('every choice is a request, not a question, so earlier captions are not mixed in', () => {
  for (const choice of [...PERSON_CHOICES, ...OBJECT_CHOICES]) assert.equal(isQuestion(choicePrompt(choice, 'thing')), false, choice.label);
});

test('object choices start with a close look (moondream answers nothing to many other wordings)', () => {
  for (const choice of OBJECT_CHOICES) assert.match(choicePrompt(choice, 'chair'), /^Look closely at the chair\. Describe /, choice.label);
  const writing = OBJECT_CHOICES.find((c) => c.id === 'writing');
  assert.match(writing.template, /say if there is none/, 'so "no writing" is an answer, not silence');
});

test('a choice question is recognised again from its text, for history titles', () => {
  for (const choice of [...PERSON_CHOICES, ...OBJECT_CHOICES]) {
    const match = matchChoicePrompt(choicePrompt(choice, 'coffee cup'));
    assert.equal(match?.choice.id, choice.id, choice.label);
    assert.equal(match?.term, choice.template.includes('{term}') ? 'coffee cup' : null, choice.label);
  }
  assert.equal(matchChoicePrompt('Describe what you see.'), null);
});

test('chipAsk names the section after the chip and choice, and keeps every sentence for people', async () => {
  const { chipAsk } = await import('../lib/chipTopics.ts');
  const clothing = PERSON_CHOICES.find((c) => c.id === 'clothing');
  assert.deepEqual(chipAsk('woman', clothing), {
    term: 'woman',
    choiceId: 'clothing',
    choiceLabel: 'Clothing',
    prompt: 'Describe what the woman is wearing: each item of clothing, its colour and its style.',
    sectionLabel: 'Woman – Clothing',
    keepAll: true
  });
  const each = PERSON_CHOICES.find((c) => c.id === 'each');
  assert.equal(chipAsk('man', each).sectionLabel, 'Each person');
  const look = OBJECT_CHOICES.find((c) => c.id === 'look');
  const lookAsk = chipAsk('laptop', look);
  assert.equal(lookAsk.sectionLabel, 'Laptop', 'a close look is filed under the object itself, as before');
  assert.equal(lookAsk.keepAll, false, 'object answers are filtered to the object');
});
