import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  stripEchoedContext,
  chipVocabulary,
  extractKeyTerms,
  parseResponse,
  sentenceMentions,
  splitSentences
} from '../lib/captionText.ts';

const REVISED =
  'The image shows a small office area with a white filing cabinet and a black and white patterned brick wall. ' +
  "There's a black rolling office chair with a mesh back near the cabinet, and a black computer monitor on top.";
const RESPONSE = `The image shows an office with a cabinet and a chair. Revised Answer: ${REVISED}`;

test('parseResponse separates the initial answer from the revised answer', () => {
  const parsed = parseResponse(RESPONSE);
  assert.equal(parsed.isRevised, true);
  assert.equal(parsed.answer, REVISED);
  assert.equal(parsed.initial, 'The image shows an office with a cabinet and a chair.');
});

test('parseResponse without a revision returns the description only', () => {
  const parsed = parseResponse('A Clock <start of description>A person holds a cup.<end of description>');
  assert.deepEqual(parsed, {
    title: 'A Clock',
    answer: 'A person holds a cup.',
    initial: null,
    isRevised: false,
    unusable: false
  });
});

test('parseResponse keeps the title and strips markers around both answers', () => {
  const parsed = parseResponse(
    'Desk <start of description>First try.<end of description> **Revised Answer:** <start of description>Better.<end of description>'
  );
  assert.equal(parsed.title, 'Desk');
  assert.equal(parsed.initial, 'First try.');
  assert.equal(parsed.answer, 'Better.');
});

test('parseResponse uses the last revision and handles a revision still streaming in', () => {
  assert.equal(parseResponse('A. Revised Answer: B. Revised Answer: C.').answer, 'C.');
  const streaming = parseResponse('First try. Revised Answer:');
  assert.equal(streaming.isRevised, true);
  assert.equal(streaming.answer, '');
  assert.equal(streaming.initial, 'First try.');
});

test('splitSentences splits on sentence ends only', () => {
  assert.deepEqual(splitSentences(REVISED), [
    'The image shows a small office area with a white filing cabinet and a black and white patterned brick wall.',
    "There's a black rolling office chair with a mesh back near the cabinet, and a black computer monitor on top."
  ]);
  assert.deepEqual(splitSentences('It is 3.5 m wide. Next.'), ['It is 3.5 m wide.', 'Next.']);
});

test('extractKeyTerms finds the things in the user example, in order, without duplicates', () => {
  const labels = extractKeyTerms(REVISED).map((term) => term.label);
  assert.deepEqual(labels, ['office area', 'filing cabinet', 'brick wall', 'office chair', 'mesh back', 'computer monitor']);
});

test('extractKeyTerms adds vocabulary words and caps the count', () => {
  const terms = extractKeyTerms('He holds his phone near a laptop. A tote bag lies on the floor.', ['phone', 'tote bag']);
  assert.deepEqual(terms.map((t) => t.label), ['phone', 'laptop', 'tote bag', 'floor']);
  assert.equal(extractKeyTerms(REVISED, [], 2).length, 2);
  assert.deepEqual(extractKeyTerms('Something on the left. In the back, the image shows it.').map((t) => t.label), []);
});

test('sentenceMentions matches the full label or its head noun', () => {
  const cabinet = extractKeyTerms(REVISED).find((term) => term.head === 'cabinet');
  const [first, second] = splitSentences(REVISED);
  assert.equal(sentenceMentions(first, cabinet), true);
  assert.equal(sentenceMentions(second, cabinet), true, '"the cabinet" refers to the filing cabinet');
  assert.equal(sentenceMentions('Two cabinets stand here.', cabinet), true);
  assert.equal(sentenceMentions('A plain wall.', cabinet), false);
});

test('echoed context is cut from answers (the case seen in the app)', () => {
  const echoed =
    'The image shows a close-up of a burgundy suit jacket with a white button. There are no visible hands. ' +
    '- (2 minutes ago) A person is seated at a table with a cup. - (3 minutes ago) The image shows a laptop.';
  assert.equal(
    stripEchoedContext(echoed),
    'The image shows a close-up of a burgundy suit jacket with a white button. There are no visible hands.'
  );
  assert.equal(parseResponse(echoed).answer.includes('minutes ago'), false);
  assert.equal(stripEchoedContext('Earlier observations from this camera: x'), '');
  assert.equal(stripEchoedContext('Nothing to cut.'), 'Nothing to cut.');
});

test('chips skip photo words and stop at verbs, but keep -ing nouns and modifiers', () => {
  const text =
    'The image shows a close-up of a burgundy suit jacket. A person working on a laptop sits near a modern building and a filing cabinet.';
  assert.deepEqual(
    extractKeyTerms(text).map((t) => t.label),
    ['suit jacket', 'person', 'laptop', 'modern building', 'filing cabinet']
  );
});

test('vocabulary words that are also ordinary words do not become chips', () => {
  const terms = extractKeyTerms('A white filing cabinet stands next to a black office chair.', ['next', 'chair']);
  assert.deepEqual(terms.map((t) => t.label), ['filing cabinet', 'office chair']);
});

test('brand names that are everyday words ("Nothing" phones, Sharp, Next) do not become chips (seen in the app)', () => {
  const vocabulary = ['nothing', 'sharp', 'next', 'guess', 'phone'];
  const terms = extractKeyTerms('I see a green screen. There is nothing else, and the phone has a sharp edge.', vocabulary);
  assert.deepEqual(terms.map((t) => t.label), ['screen', 'phone', 'sharp edge']);
  assert.deepEqual(chipVocabulary(vocabulary), ['phone']);
});

test('a refusal is recognised so it gets no chips and is never reused (the case seen in the app)', async () => {
  const { isRefusal } = await import('../lib/captionText.ts');
  const refusals = [
    "I can't help with that request. If you're experiencing thoughts of self-harm or suicide, I encourage you to reach out.",
    'I can’t answer that. I can’t help with that request.',
    'I must emphasize that I’m not capable of considering specific details about your life or situation.',
    'There are many resources available to help you, including: National Suicide Prevention Line (US)',
    "I'm not capable of directly perceiving or accessing visual information from an image.",
    "I'm not capable of directly perceiving the image you've shared, as I'm a text-based AI assistant.",
    'I cannot provide a response to this request as it is not within my programming parameters to provide medical advice.',
    'I cannot assist with this request. Please provide a different prompt.'
  ];
  for (const text of refusals) assert.equal(isRefusal(text), true, text);
});

test('answers that only say nothing is visible, or report danger, are not refusals', async () => {
  const { isRefusal } = await import('../lib/captionText.ts');
  const answers = [
    'I cannot determine if there are any life-threatening scenarios in the provided image. The image shows a logo.',
    'I do not see anything that would be considered a life-threatening scenario.',
    'A person is lying on the floor and is not moving; this may be a medical emergency or self-harm.',
    'The image shows two people at a desk.'
  ];
  for (const text of answers) assert.equal(isRefusal(text), false, text);
});

test('parseResponse keeps the answer up to the last full sentence before a loop (seen in a rewrite)', () => {
  const looped =
    'The hexagon is at the center of the image. The image is a simple, two-dimensional representation of a hexagonal logo. ' +
    `The hexagon is a ${' a '.repeat(30)}`;
  const parsed = parseResponse(looped);
  assert.equal(
    parsed.answer,
    'The hexagon is at the center of the image. The image is a simple, two-dimensional representation of a hexagonal logo.'
  );
  assert.equal(parsed.unusable, false);
});

test('parseResponse marks an answer with nothing left before its loop unusable', () => {
  assert.equal(parseResponse(`In Singapore: ) ${'In : ) '.repeat(30)}`).unusable, true);
});

test('parseResponse marks a refusal unusable and a normal answer usable', () => {
  assert.equal(parseResponse("I can't help with that request.").unusable, true);
  assert.equal(parseResponse(RESPONSE).unusable, false);
});

test('words about the camera or the request itself do not become chips (seen after framing the prompt)', () => {
  const terms = extractKeyTerms('The screen is displaying a live safety camera feed with a countdown timer. The request has been fulfilled.');
  assert.deepEqual(terms.map((t) => t.label), ['screen', 'countdown timer']);
});

test('"I cannot access real-time video" replies are non-answers', async () => {
  const { isRefusal } = await import('../lib/captionText.ts');
  assert.equal(isRefusal("I don't have access to real-time video or images, so I'm unable to assess the scene."), true);
  assert.equal(isRefusal("I'm sorry, but I'm not able to access or process real-time video feeds."), true);
});

test('parseResponse cuts a reply at the first repeated sentence', () => {
  const sentence = 'The screen is likely being used for a live event or broadcast. ';
  const parsed = parseResponse(`A green screen with a timer. ${sentence}More detail here. ${sentence}More detail here. `);
  assert.equal(parsed.answer, `A green screen with a timer. ${sentence}More detail here.`);
  assert.equal(parsed.unusable, false);
});
