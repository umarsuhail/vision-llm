import test from 'node:test';
import assert from 'node:assert/strict';
import { BackendGate } from '../lib/backendGate.ts';

// Minimal fake clock so the tests do not depend on real timers.
const createClock = () => {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  return {
    timers: {
      now: () => now,
      setTimeout: (fn, ms) => {
        const id = nextId++;
        timers.set(id, { at: now + ms, fn });
        return id;
      },
      clearTimeout: (id) => {
        timers.delete(id);
      }
    },
    async advance(ms) {
      const target = now + ms;
      for (;;) {
        let next = null;
        for (const [id, t] of timers) {
          if (t.at <= target && (next === null || t.at < next.t.at)) next = { id, t };
        }
        if (!next) break;
        timers.delete(next.id);
        now = next.t.at;
        next.t.fn();
        await flush();
      }
      now = target;
      await flush();
    }
  };
};

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};

/** A fake vision backend whose answers the test controls. Each call is recorded in `calls`. */
const createBackend = () => {
  const calls = [];
  const call = (signal) =>
    new Promise((resolve, reject) => {
      let stream;
      const body = new ReadableStream({
        start(c) {
          stream = c;
        }
      });
      signal.addEventListener('abort', () => {
        reject(signal.reason);
        try {
          stream.error(signal.reason);
        } catch {
          // already closed
        }
      });
      calls.push({
        signal,
        respond: (status = 200) => resolve(new Response(body, { status })),
        send: (text) => stream.enqueue(new TextEncoder().encode(text)),
        end: () => stream.close(),
        fail: (error) => reject(error)
      });
    });
  return { call, calls };
};

const createLog = () => {
  const lines = { info: [], warn: [] };
  return {
    lines,
    log: { info: (m) => lines.info.push(m), warn: (m) => lines.warn.push(m) }
  };
};

const setup = (overrides = {}) => {
  const clock = createClock();
  const { log, lines } = createLog();
  const gate = new BackendGate({
    responseTimeoutMs: 1000,
    maxBusyMs: 5000,
    slowMs: 500,
    timers: clock.timers,
    log,
    ...overrides
  });
  return { clock, gate, backend: createBackend(), lines };
};

test('streams the backend answer to the browser', async () => {
  const { gate, backend } = setup();
  const pending = gate.forward(backend.call);
  await flush();
  backend.calls[0].respond();
  const result = await pending;
  assert.equal(result.kind, 'response');
  assert.equal(result.response.status, 200);
  backend.calls[0].send('hello ');
  backend.calls[0].send('world');
  backend.calls[0].end();
  assert.equal(await new Response(result.body).text(), 'hello world');
});

test('sends the next frame only after the backend has finished the current answer', async () => {
  const { gate, backend } = setup();
  const first = gate.forward(backend.call);
  await flush();
  backend.calls[0].respond();
  await first;

  void gate.forward(backend.call);
  await flush();
  assert.equal(backend.calls.length, 1, 'second frame must wait while the first answer is still streaming');

  backend.calls[0].end();
  await flush();
  assert.equal(backend.calls.length, 2);
});

test('keeps the backend reserved after the browser gives up, until the backend finishes', async () => {
  const { gate, backend } = setup();
  const browser = new AbortController();
  const first = gate.forward(backend.call, browser.signal);
  await flush();
  browser.abort();
  assert.equal((await first).kind, 'client-gone');
  assert.equal(backend.calls[0].signal.aborted, false, 'the backend keeps working anyway, so its call is not cut');

  void gate.forward(backend.call);
  await flush();
  assert.equal(backend.calls.length, 1, 'the next frame must not pile onto the busy backend');

  backend.calls[0].respond();
  backend.calls[0].end();
  await flush();
  assert.equal(backend.calls.length, 2);
});

test('keeps the backend reserved when the browser leaves in the middle of an answer', async () => {
  const { gate, backend } = setup();
  const first = gate.forward(backend.call);
  await flush();
  backend.calls[0].respond();
  const result = await first;
  backend.calls[0].send('partial');
  await result.body.cancel();

  void gate.forward(backend.call);
  await flush();
  assert.equal(backend.calls.length, 1);

  backend.calls[0].end();
  await flush();
  assert.equal(backend.calls.length, 2);
});

test('answers with a timeout when the backend has not started answering in time, without cancelling it', async () => {
  const { clock, gate, backend } = setup();
  const first = gate.forward(backend.call);
  await flush();
  await clock.advance(1000);
  const result = await first;
  assert.equal(result.kind, 'timeout');
  assert.equal(result.phase, 'upstream');
  assert.equal(backend.calls[0].signal.aborted, false);

  void gate.forward(backend.call);
  await flush();
  assert.equal(backend.calls.length, 1, 'the backend is still on the timed-out frame');

  backend.calls[0].respond();
  backend.calls[0].end();
  await flush();
  assert.equal(backend.calls.length, 2);
});

test('gives up on a frame still waiting for an earlier one when the time limit passes', async () => {
  const { clock, gate, backend } = setup();
  const first = gate.forward(backend.call);
  await flush();
  backend.calls[0].respond();
  await first;

  const second = gate.forward(backend.call);
  await clock.advance(1000);
  const result = await second;
  assert.equal(result.kind, 'timeout');
  assert.equal(result.phase, 'queue');

  backend.calls[0].end();
  await flush();
  assert.equal(backend.calls.length, 1, 'a frame nobody waits for any more is never sent');
});

test('drops a waiting frame whose browser has left', async () => {
  const { gate, backend } = setup();
  const first = gate.forward(backend.call);
  await flush();
  backend.calls[0].respond();
  await first;

  const browser = new AbortController();
  const second = gate.forward(backend.call, browser.signal);
  browser.abort();
  assert.equal((await second).kind, 'client-gone');

  backend.calls[0].end();
  await flush();
  assert.equal(backend.calls.length, 1);
});

test('stops waiting for a backend that never finishes after the hard limit', async () => {
  const { clock, gate, backend } = setup();
  const first = gate.forward(backend.call);
  await flush();
  await clock.advance(1000);
  assert.equal((await first).kind, 'timeout');

  await clock.advance(4000);
  assert.equal(backend.calls[0].signal.aborted, true);

  void gate.forward(backend.call);
  await flush();
  assert.equal(backend.calls.length, 2);
});

test('reports a connection failure and frees the backend at once', async () => {
  const { gate, backend } = setup();
  const first = gate.forward(backend.call);
  await flush();
  backend.calls[0].fail(new Error('connect ECONNREFUSED'));
  const result = await first;
  assert.equal(result.kind, 'error');
  assert.match(result.error.message, /ECONNREFUSED/);

  void gate.forward(backend.call);
  await flush();
  assert.equal(backend.calls.length, 2);
});

test('logs why a frame was abandoned and when the backend finally finished it', async () => {
  const { clock, gate, backend, lines } = setup();
  const first = gate.forward(backend.call);
  await flush();
  await clock.advance(1000);
  await first;
  assert.ok(lines.warn.some((l) => l.includes('did not answer within 1.0 s')), lines.warn.join('\n'));

  await clock.advance(500);
  backend.calls[0].respond();
  backend.calls[0].end();
  await flush();
  assert.ok(lines.info.some((l) => l.includes('finished an abandoned request after 1.5 s')), lines.info.join('\n'));
});

test('logs a backend that is slow to start answering', async () => {
  const { clock, gate, backend, lines } = setup();
  const first = gate.forward(backend.call);
  await flush();
  await clock.advance(700);
  backend.calls[0].respond();
  backend.calls[0].end();
  await first;
  assert.ok(lines.warn.some((l) => l.includes('took 0.7 s to start answering')), lines.warn.join('\n'));
});
