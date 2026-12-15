import test from 'node:test';
import assert from 'node:assert/strict';
import { findRepetitionLoop } from '../lib/repetition.ts';

const SCREENSHOT_LOOP =
  'There are many resources available to help you, including: National Suicide Prevention Line (US): ' +
  '1-800-RE-POST In Singapore: ) ' +
  'In : ) '.repeat(30);

test('finds the start of a short piece repeated over and over (the case seen in the app)', () => {
  const start = findRepetitionLoop(SCREENSHOT_LOOP);
  assert.ok(start > 0);
  assert.ok(SCREENSHOT_LOOP.slice(0, start).endsWith('In Singapore: ) '), SCREENSHOT_LOOP.slice(start - 20, start + 10));
});

test('finds a single character repeated (soft hyphens seen from the model)', () => {
  const text = `Check out this article: <https://www.ber${'­'.repeat(120)}`;
  assert.equal(findRepetitionLoop(text), text.indexOf('­'));
});

test('finds a run of dots (seen in a rewrite)', () => {
  const text = `they are instead a  a  ${'. '.repeat(30)}`;
  assert.ok(findRepetitionLoop(text) !== -1);
});

test('finds a repeated sentence', () => {
  const sentence = 'The man is wearing a blue shirt and holding a white cup. ';
  const text = `A kitchen. ${sentence.repeat(4)}`;
  assert.equal(findRepetitionLoop(text), 'A kitchen. '.length);
});

test('finds a loop that is cut off in the middle of the repeated piece', () => {
  const text = `Fine start. ${'In : ) '.repeat(20)}In :`;
  assert.ok(findRepetitionLoop(text) >= 'Fine start.'.length);
});

test('leaves normal captions alone', () => {
  const captions = [
    'This image appears to be taken in an office environment, specifically in a software development or IT department. ' +
      'The two individuals are sitting in front of a computer monitor, likely working on a project or meeting to discuss their work.',
    'A person holds a red cup. A person holds a red cup.',
    '* A hexagon:\n\t+ The hexagon is the main shape of the logo.\n\t+ It has a gradient color scheme.\n\t+ It is outlined.',
    'Wait... ... ... what is that?',
    ''
  ];
  for (const caption of captions) assert.equal(findRepetitionLoop(caption), -1, caption);
});

test('only a loop at the end counts: the model has stopped looping if it went on normally', () => {
  const text = `${'In : ) '.repeat(20)}and then the answer carried on with normal words.`;
  assert.equal(findRepetitionLoop(text), -1);
});

test('with a window, positions are still reported in the whole text', () => {
  const prefix = Array.from({ length: 100 }, (_, i) => `word${i}`).join(' ');
  const text = `${prefix} ${'In : ) '.repeat(20)}`;
  const start = findRepetitionLoop(text, { window: 200 });
  assert.ok(start >= prefix.length, String(start));
  assert.ok(text.slice(start).startsWith('In') || text.slice(start).startsWith(' In'), text.slice(start, start + 10));
});

test('findRepeatedSentence points at the second copy of a sentence (the 4-sentence cycle seen in a rewrite)', async () => {
  const { findRepeatedSentence } = await import('../lib/repetition.ts');
  const cycle =
    'The screen is likely being used for a live event or broadcast. ' +
    'The screen is currently showing a green screen with a countdown timer in the top left corner. ' +
    'The timer is counting down from 00:04:30. ' +
    'The screen is likely a part of a live event or broadcast, such as a sports event. ';
  const text = `The screen shows a green background. ${cycle}${cycle}${cycle}`;
  const at = findRepeatedSentence(text);
  assert.equal(at, `The screen shows a green background. ${cycle}`.length);
});

test('findRepeatedSentence ignores short sentences and captions without repeats', async () => {
  const { findRepeatedSentence } = await import('../lib/repetition.ts');
  assert.equal(findRepeatedSentence('Yes. A person holds a cup. Yes. The cup is red.'), -1);
  assert.equal(findRepeatedSentence('A person sits at a desk. A cup is on the desk.'), -1);
});

test('findDegeneration reports the earliest of a character loop and a repeated sentence', async () => {
  const { findDegeneration } = await import('../lib/repetition.ts');
  const sentence = 'A man is wearing a blue shirt and a hat. ';
  assert.equal(findDegeneration(`Intro. ${sentence}${sentence}`), `Intro. ${sentence}`.length);
  assert.equal(findDegeneration(`Intro. ${'In : ) '.repeat(20)}`), 'Intro. '.length);
  assert.equal(findDegeneration('A normal caption. Nothing repeats here.'), -1);
});
