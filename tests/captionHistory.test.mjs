import test from 'node:test';
import assert from 'node:assert/strict';
import { appendHistory, countHistoryItems } from '../lib/captionHistory.ts';

const groupTexts = (groups) => groups.map((g) => [g.prompt, g.items.map((i) => i.text)]);

test('appends a new group at the top for an unseen prompt', () => {
  const next = appendHistory([], 'a cat', 'describe', 1000);
  assert.deepEqual(groupTexts(next), [['describe', ['a cat']]]);
});

test('prepends to an existing group and moves that group to the top', () => {
  let h = appendHistory([], 'first', 'p1', 1000);
  h = appendHistory(h, 'second', 'p2', 2000);
  h = appendHistory(h, 'third', 'p1', 3000);
  assert.deepEqual(groupTexts(h), [
    ['p1', ['third', 'first']],
    ['p2', ['second']]
  ]);
});

test('ignores empty text', () => {
  const h = appendHistory([], '', 'p1', 1000);
  assert.deepEqual(h, []);
});

test('does not add a duplicate when the newest item of the group has the same text', () => {
  let h = appendHistory([], 'same', 'p1', 1000);
  const again = appendHistory(h, 'same', 'p1', 2000);
  assert.equal(again, h, 'returns the same array instance so React skips the render');
  assert.deepEqual(groupTexts(again), [['p1', ['same']]]);
});

test('still moves the group to the top on a duplicate when another group is above it', () => {
  let h = appendHistory([], 'same', 'p1', 1000);
  h = appendHistory(h, 'other', 'p2', 2000);
  h = appendHistory(h, 'same', 'p1', 3000);
  assert.deepEqual(groupTexts(h), [
    ['p1', ['same']],
    ['p2', ['other']]
  ]);
});

test('keeps item times strictly increasing so they can serve as React keys', () => {
  let h = appendHistory([], 'a', 'p1', 1000);
  h = appendHistory(h, 'b', 'p1', 1000);
  h = appendHistory(h, 'c', 'p1', 999);
  const times = h[0].items.map((i) => i.time);
  assert.deepEqual(times, [1002, 1001, 1000]);
});

test('caps the total number of items, dropping the oldest from the bottom groups', () => {
  let h = [];
  for (let i = 0; i < 5; i++) h = appendHistory(h, `old-${i}`, 'old', 1000 + i, 6);
  for (let i = 0; i < 4; i++) h = appendHistory(h, `new-${i}`, 'new', 2000 + i, 6);
  assert.equal(countHistoryItems(h), 6);
  assert.deepEqual(groupTexts(h), [
    ['new', ['new-3', 'new-2', 'new-1', 'new-0']],
    ['old', ['old-4', 'old-3']]
  ]);
});

test('removes groups that become empty after capping', () => {
  let h = [];
  h = appendHistory(h, 'x', 'old', 1000, 2);
  h = appendHistory(h, 'y', 'new', 2000, 2);
  h = appendHistory(h, 'z', 'new', 3000, 2);
  assert.deepEqual(groupTexts(h), [['new', ['z', 'y']]]);
});

test('replaceHistoryText swaps a caption in place, keeping its time and position', async () => {
  const { replaceHistoryText } = await import('../lib/captionHistory.ts');
  const groups = [
    { prompt: 'b', items: [{ text: 'b1', time: 5 }] },
    { prompt: 'a', items: [{ text: 'a2', time: 4 }, { text: 'a1', time: 3 }] }
  ];
  const next = replaceHistoryText(groups, 'a', 'a2', 'a2 rewritten', 99);
  assert.deepEqual(next, [
    { prompt: 'b', items: [{ text: 'b1', time: 5 }] },
    { prompt: 'a', items: [{ text: 'a2 rewritten', time: 4 }, { text: 'a1', time: 3 }] }
  ]);
  assert.deepEqual(groups[1].items[0].text, 'a2', 'the input is not changed');
});

test('replaceHistoryText adds the caption when the old one is no longer in the history', async () => {
  const { replaceHistoryText } = await import('../lib/captionHistory.ts');
  const groups = [{ prompt: 'a', items: [{ text: 'a1', time: 3 }] }];
  assert.deepEqual(groupTexts(replaceHistoryText(groups, 'a', 'gone', 'new', 10)), [['a', ['new', 'a1']]]);
  assert.deepEqual(groupTexts(replaceHistoryText([], 'p', 'gone', 'new', 10)), [['p', ['new']]]);
});
