import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidApiKey, parseApiKeys, readApiKey } from '../lib/apiKey.ts';

test('parseApiKeys splits a comma-separated list and drops blanks', () => {
  assert.deepEqual(parseApiKeys(' key-one , key-two ,, '), ['key-one', 'key-two']);
  assert.deepEqual(parseApiKeys(undefined), []);
  assert.deepEqual(parseApiKeys(''), []);
});

test('readApiKey takes a Bearer token (OpenAI SDKs) or an X-API-Key header', () => {
  assert.equal(readApiKey(new Headers({ authorization: 'Bearer abc123' })), 'abc123');
  assert.equal(readApiKey(new Headers({ authorization: 'bearer   abc123  ' })), 'abc123');
  assert.equal(readApiKey(new Headers({ 'x-api-key': 'xyz' })), 'xyz');
  assert.equal(readApiKey(new Headers({ authorization: 'Basic dXNlcjpwYXNz' })), null);
  assert.equal(readApiKey(new Headers()), null);
});

test('isValidApiKey accepts only a configured key', () => {
  const keys = ['vlm_first', 'vlm_second'];
  assert.equal(isValidApiKey('vlm_second', keys), true);
  assert.equal(isValidApiKey('vlm_secon', keys), false);
  assert.equal(isValidApiKey('', keys), false);
  assert.equal(isValidApiKey(null, keys), false);
  assert.equal(isValidApiKey('anything', []), false);
});
