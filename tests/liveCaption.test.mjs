import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveCaptionStore } from '../lib/liveCaption.ts';

const rag = { reason: 'not-question', context: [], modelPrompt: 'p' };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('a normal request streams its text into the card', async () => {
  const store = new LiveCaptionStore();
  store.begin('Describe', rag);
  store.update('A desk');
  await wait(200);
  assert.equal(store.getSnapshot().status, 'streaming');
  assert.equal(store.getSnapshot().text, 'A desk');
});

test('a quiet update keeps the current caption readable until the new one is complete', async () => {
  const store = new LiveCaptionStore();
  store.begin('Describe', rag);
  store.finish('A cup on a desk.', 'Describe', rag);
  store.begin('Describe', rag, { quiet: true });
  assert.equal(store.getSnapshot().status, 'updating');
  assert.equal(store.getSnapshot().text, 'A cup on a desk.');
  store.update('An empty');
  await wait(200);
  assert.equal(store.getSnapshot().text, 'A cup on a desk.', 'partial text is not shown');
  store.finish('An empty desk.', 'Describe', rag);
  assert.equal(store.getSnapshot().status, 'done');
  assert.equal(store.getSnapshot().text, 'An empty desk.');
});

test('a failed quiet update leaves the current caption as it was', () => {
  const store = new LiveCaptionStore();
  store.finish('A cup on a desk.', 'Describe', rag);
  store.begin('Describe', rag, { quiet: true });
  store.fail();
  assert.equal(store.getSnapshot().status, 'done');
  assert.equal(store.getSnapshot().text, 'A cup on a desk.');
});

test('a quiet update with nothing on screen yet streams like a normal one', () => {
  const store = new LiveCaptionStore();
  store.begin('Describe', rag, { quiet: true });
  assert.equal(store.getSnapshot().status, 'waiting');
});

test('finish records when the caption appeared, for the minimum reading time', () => {
  const store = new LiveCaptionStore();
  const before = Date.now();
  store.finish('A desk.', 'Describe', rag);
  assert.ok(store.getSnapshot().finishedAt >= before);
});
