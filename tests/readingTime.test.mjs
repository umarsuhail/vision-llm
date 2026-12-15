import test from 'node:test';
import assert from 'node:assert/strict';
import { AVERAGE_WPM, MAX_READING_MS, MIN_READING_MS, countWords, readingTimeMs } from '../lib/readingTime.ts';

test('countWords counts words, not spaces or punctuation', () => {
  assert.equal(countWords('  A man,  at a desk —  typing. '), 6);
  assert.equal(countWords(''), 0);
});

test('readingTimeMs follows the average reading speed plus a moment to look', () => {
  const words = Array.from({ length: 119 }, () => 'word').join(' ');
  // 119 words at 238 wpm is 30 s, which is the cap; 60 words is about 15 s plus 1 s.
  assert.equal(readingTimeMs(words), MAX_READING_MS);
  const sixty = Array.from({ length: 60 }, () => 'word').join(' ');
  assert.equal(readingTimeMs(sixty), Math.round(1000 + (60 * 60_000) / AVERAGE_WPM));
});

test('readingTimeMs never goes below the minimum for a short caption', () => {
  assert.equal(readingTimeMs('A cup.'), MIN_READING_MS);
  assert.equal(readingTimeMs(''), MIN_READING_MS);
});

test('readingTimeMs takes longer for longer captions', () => {
  assert.ok(readingTimeMs('one two three four five six seven eight nine ten '.repeat(3)) > readingTimeMs('one two three four five six seven eight nine ten'));
});
