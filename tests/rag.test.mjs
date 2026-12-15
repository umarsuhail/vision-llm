import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAugmentedPrompt, describeAge, isQuestion, mergeContext, retrieveContext, retrievePinned, tokenize } from '../lib/rag.ts';

const NOW = 1_000_000_000;
const MIN = 60_000;
const doc = (text, minutesAgo, prompt = 'Describe this image') => ({ text, prompt, time: NOW - minutesAgo * MIN });

test('tokenize drops stop words and folds simple plurals', () => {
  assert.deepEqual(tokenize('What is in the image? Two phones and the batteries.'), ['phone', 'battery']);
});

test('retrieveContext returns relevant captions, best first', () => {
  const docs = [
    doc('A white wall with a clock.', 1),
    doc('A person holds a red phone in the right hand.', 2),
    doc('A phone and a laptop sit on the desk.', 3)
  ];
  const result = retrieveContext(docs, 'what phone is the person holding', { now: NOW });
  assert.deepEqual(result.map((r) => r.text), [
    'A person holds a red phone in the right hand.',
    'A phone and a laptop sit on the desk.'
  ]);
});

test('retrieveContext ignores unrelated, empty, duplicate and stale captions', () => {
  const docs = [
    doc('A phone on a desk.', 1),
    doc('A phone on a desk.', 2),
    doc('', 1),
    doc('A phone held up to the camera.', 45),
    doc('A white wall.', 1)
  ];
  const result = retrieveContext(docs, 'phone', { now: NOW });
  assert.deepEqual(result.map((r) => r.text), ['A phone on a desk.']);
  assert.deepEqual(retrieveContext(docs, 'describe this image', { now: NOW }), [], 'only stop words: no retrieval');
});

test('retrieveContext prefers recent captions when relevance is equal', () => {
  const docs = [doc('A cup on a table.', 20), doc('A cup on a shelf.', 1)];
  assert.equal(retrieveContext(docs, 'cup', { now: NOW })[0].text, 'A cup on a shelf.');
});

test('buildAugmentedPrompt leaves the question untouched without context', () => {
  assert.equal(buildAugmentedPrompt('What am I holding?', [], NOW), 'What am I holding?');
});

test('buildAugmentedPrompt appends labelled, size-limited context', () => {
  const long = 'word '.repeat(400);
  const prompt = buildAugmentedPrompt(
    'What am I holding?',
    [{ ...doc('A person holds a red phone.', 0.2), score: 1 }, { ...doc(long, 3), score: 0.5 }],
    NOW,
    300
  );
  const lines = prompt.split('\n');
  assert.match(lines[0], /may be outdated, do not repeat them/);
  assert.equal(lines[1], '- (just now) A person holds a red phone.');
  assert.match(lines[2], /^- \(3 min ago\) word/);
  assert.ok(lines[2].length < 170, 'each context entry is truncated');
  assert.equal(lines.at(-1), 'Answer about the current image only: What am I holding?', 'question comes last');
});

test('isQuestion accepts questions and rejects description prompts', () => {
  assert.equal(isQuestion('what is next to the cabinet'), true);
  assert.equal(isQuestion('Is the person holding a phone'), true);
  assert.equal(isQuestion('Tell me the colour of the cup?'), true);
  assert.equal(isQuestion('Describe this image in detail, focusing on any visible hands or gestures.'), false);
  assert.equal(isQuestion('List the objects on the desk'), false);
});

test('retrievePinned uses pins of any age, without fading them', () => {
  const pins = [doc('A man in a red jacket with a black bag.', 600), doc('A blue umbrella by the door.', 1)];
  const found = retrievePinned(pins, 'Is the man in the red jacket back?', 2);
  assert.equal(found.length, 1);
  assert.equal(found[0].text, 'A man in a red jacket with a black bag.');
  assert.equal(found[0].pinned, true);
});

test('mergeContext puts pinned answers first, drops repeats and caps the total', () => {
  const pinned = [{ ...doc('Pinned one.', 90), score: 0.1, pinned: true }];
  const recent = [
    { ...doc('Recent one.', 1), score: 5 },
    { ...doc('pinned one.', 2), score: 4 },
    { ...doc('Recent two.', 3), score: 3 },
    { ...doc('Recent three.', 4), score: 2 }
  ];
  assert.deepEqual(
    mergeContext(pinned, recent, 3).map((d) => d.text),
    ['Pinned one.', 'Recent one.', 'Recent two.']
  );
});

test('buildAugmentedPrompt labels pinned answers', () => {
  const prompt = buildAugmentedPrompt('Who is there?', [{ ...doc('A red jacket.', 180), score: 1, pinned: true }], NOW);
  assert.equal(prompt.split('\n')[1], '- (pinned, 3 h ago) A red jacket.');
});

test('describeAge switches to hours and days for old pins', () => {
  assert.equal(describeAge(30 * MIN), '30 min ago');
  assert.equal(describeAge(150 * MIN), '3 h ago');
  assert.equal(describeAge(3 * 24 * 60 * MIN), '3 days ago');
});
