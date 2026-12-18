import test from 'node:test';
import assert from 'node:assert/strict';
import { LruMap } from '../lib/lruMap.ts';

test('gives back what was stored', () => {
  const cache = new LruMap(3);
  cache.set('a', 1);
  assert.equal(cache.get('a'), 1);
  assert.equal(cache.get('missing'), undefined);
});

test('drops the least recently used entry once full', () => {
  const cache = new LruMap(2);
  cache.set('a', 1);
  cache.set('b', 2);
  cache.set('c', 3);
  assert.equal(cache.get('a'), undefined);
  assert.equal(cache.get('b'), 2);
  assert.equal(cache.get('c'), 3);
  assert.equal(cache.size, 2);
});

test('a read keeps an entry from being dropped', () => {
  const cache = new LruMap(2);
  cache.set('a', 1);
  cache.set('b', 2);
  cache.get('a');
  cache.set('c', 3);
  assert.equal(cache.get('a'), 1);
  assert.equal(cache.get('b'), undefined);
});

test('setting an existing key replaces its value without growing', () => {
  const cache = new LruMap(2);
  cache.set('a', 1);
  cache.set('b', 2);
  cache.set('a', 10);
  cache.set('c', 3);
  assert.equal(cache.get('a'), 10);
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.size, 2);
});

test('entries lists every key and value', () => {
  const cache = new LruMap(5);
  cache.set('a', 1);
  cache.set('b', 2);
  assert.deepEqual([...cache.entries()].sort(), [['a', 1], ['b', 2]]);
});

test('refuses a size below one', () => {
  assert.throws(() => new LruMap(0));
});
