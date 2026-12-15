import test from 'node:test';
import assert from 'node:assert/strict';
import { planRetry } from '../lib/retryPolicy.ts';

test('waits before retrying after the browser times out, instead of retrying at once', () => {
  const plan = planRetry({ kind: 'timeout' }, 0);
  assert.equal(plan.delayMs, 5000);
});

test('doubles the wait after each consecutive backend failure, up to one minute', () => {
  const delays = [0, 1, 2, 3, 4, 5].map((attempt) => planRetry({ kind: 'timeout' }, attempt).delayMs);
  assert.deepEqual(delays, [5000, 10000, 20000, 40000, 60000, 60000]);
});

test('tells the user the backend is not responding and when the next try is', () => {
  assert.equal(
    planRetry({ kind: 'timeout' }, 1).toast,
    'The vision backend is not responding. Retrying in 10 s.'
  );
});

test('treats 502, 503 and 504 from the server as an unavailable backend and shows its message', () => {
  for (const status of [502, 503, 504]) {
    const plan = planRetry({ kind: 'http', status, message: 'The vision backend did not answer within 60 s.' }, 0);
    assert.equal(plan.delayMs, 5000, `status ${status}`);
    assert.equal(plan.toast, 'The vision backend did not answer within 60 s. Retrying in 5 s.');
    assert.equal(plan.nextAttempt, 1);
  }
});

test('keeps counting backend failures so the wait keeps growing', () => {
  assert.equal(planRetry({ kind: 'timeout' }, 7).nextAttempt, 8);
});

test('retries other errors quickly and silently three times', () => {
  for (const attempt of [0, 1, 2]) {
    const plan = planRetry({ kind: 'http', status: 500, message: 'boom' }, attempt);
    assert.deepEqual(plan, { delayMs: 1000, toast: null, nextAttempt: attempt + 1 });
  }
});

test('adds the technical detail to error messages, but not to backend-not-responding messages', () => {
  const detail = ' Detail: {"code":"X"}';
  assert.equal(planRetry({ kind: 'http', status: 500, message: 'boom', detail }, 3).toast, `Caption error: boom${detail}`);
  assert.equal(
    planRetry({ kind: 'http', status: 504, message: 'Too slow.', detail }, 0).toast,
    'Too slow. Retrying in 5 s.'
  );
});

test('reports an error that keeps happening and starts counting again', () => {
  assert.deepEqual(planRetry({ kind: 'network', message: 'Failed to fetch' }, 3), {
    delayMs: 5000,
    toast: 'Caption error: Failed to fetch',
    nextAttempt: 0
  });
});
