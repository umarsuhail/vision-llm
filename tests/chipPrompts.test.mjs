import test from 'node:test';
import assert from 'node:assert/strict';
import { addTopicDetail, askAboutPrompt, elaboratePrompt, hasTopicDetail, splitTopicDetails } from '../lib/chipPrompts.ts';

const CAPTION =
  'In the image, a person is standing in a park, wearing a gray coat and a red scarf. ' +
  'The person is holding a red coffee cup in their right hand and a white flower in their left hand.';

test('asking about a chip makes a description prompt about that object', () => {
  const prompt = askAboutPrompt('office chair');
  assert.match(prompt, /office chair/);
  assert.doesNotMatch(prompt, /\?\s*$/, 'not a question, so earlier captions are not mixed in');
});

test('the add-detail prompt asks for a close look at one object (the wording that kept moondream on topic)', () => {
  const prompt = elaboratePrompt('scarf');
  assert.match(prompt, /^Look closely at the scarf\./);
  assert.match(prompt, /colour, shape, material/);
  assert.doesNotMatch(prompt, /\?\s*$/);
});

test('detail is added under the caption, which stays as it was', () => {
  const answer = 'The scarf is red and made of a soft, fuzzy material. It is knitted and long.';
  const next = addTopicDetail(CAPTION, 'scarf', answer);
  assert.ok(next.startsWith(CAPTION), 'the original caption is kept word for word');
  assert.deepEqual(splitTopicDetails(next), {
    main: CAPTION,
    details: [{ label: 'Scarf', text: answer }]
  });
});

test('only sentences about the topic are added, and none the caption already has', () => {
  const answer =
    'In the image, a person is standing in a park, wearing a gray coat and a red scarf. ' +
    'The image shows a park with trees. ' +
    'The scarf is red and knitted. ' +
    'The scarf hangs down to the waist.';
  const next = addTopicDetail(CAPTION, 'scarf', answer);
  assert.deepEqual(splitTopicDetails(next).details, [
    { label: 'Scarf', text: 'The scarf is red and knitted. The scarf hangs down to the waist.' }
  ]);
});

test('an answer that never names the topic still adds its first new sentences', () => {
  const next = addTopicDetail(CAPTION, 'flower', 'It is a daisy with white petals. It has a yellow centre. It is small. It is fresh.');
  assert.equal(splitTopicDetails(next).details[0].text, 'It is a daisy with white petals. It has a yellow centre.');
});

test('nothing new about the topic means nothing is added', () => {
  assert.equal(addTopicDetail(CAPTION, 'scarf', ''), null);
  assert.equal(addTopicDetail(CAPTION, 'scarf', 'In the image, a person is standing in a park, wearing a gray coat and a red scarf.'), null);
});

test('several topics stack up, and a topic already added is recognised', () => {
  let text = addTopicDetail(CAPTION, 'scarf', 'The scarf is red and knitted.');
  text = addTopicDetail(text, 'red coffee cup', 'The red coffee cup is made of paper and has a white lid.');
  assert.deepEqual(splitTopicDetails(text).details.map((d) => d.label), ['Scarf', 'Red coffee cup']);
  assert.equal(hasTopicDetail(text, 'scarf'), true);
  assert.equal(hasTopicDetail(text, 'Red coffee cup'), true);
  assert.equal(hasTopicDetail(text, 'flower'), false);
});

test('a caption without added detail splits into just the main text', () => {
  assert.deepEqual(splitTopicDetails(CAPTION), { main: CAPTION, details: [] });
});

test('a section can have its own name, so one person can get several (clothing, mood…)', () => {
  let text = addTopicDetail(CAPTION, 'woman', 'The woman is wearing a gray coat and a red scarf.', { label: 'Woman – Clothing' });
  text = addTopicDetail(text, 'woman', 'The woman looks relaxed.', { label: 'Woman – Mood & body language' });
  assert.deepEqual(splitTopicDetails(text).details.map((d) => d.label), ['Woman – Clothing', 'Woman – Mood & body language']);
  assert.equal(hasTopicDetail(text, 'Woman – Clothing'), true);
  assert.equal(hasTopicDetail(text, 'woman'), false);
});

test('"she" and "he" carry on about the topic like "it" does', () => {
  const next = addTopicDetail(CAPTION, 'woman', 'The woman looks calm. She is smiling slightly. The park is quiet.');
  assert.equal(splitTopicDetails(next).details[0].text, 'The woman looks calm. She is smiling slightly.');
});

test('keepAll adds every new sentence (answers about people are about them throughout)', () => {
  const answer = 'There are three people. The person on the left wears white. The man in the middle uses a laptop.';
  const next = addTopicDetail(CAPTION, 'person', answer, { label: 'Each person', keepAll: true });
  assert.equal(splitTopicDetails(next).details[0].text, answer);
});
