import test from 'node:test';
import assert from 'node:assert/strict';
import { SequentialRunner } from '../lib/sequentialRunner.ts';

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
    pendingCount: () => timers.size,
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

// A task whose completion the test controls.
const createTask = () => {
  const started = [];
  const resolvers = [];
  const task = () =>
    new Promise((resolve) => {
      started.push(Date.now);
      resolvers.push(resolve);
    });
  return {
    task,
    starts: () => started.length,
    async finish(result) {
      const r = resolvers.shift();
      r(result);
      await flush();
    }
  };
};

test('auto mode runs the task once at the initial delay', async () => {
  const clock = createClock();
  const t = createTask();
  const runner = new SequentialRunner(t.task, clock.timers);
  runner.startAuto(5000, 1000);
  assert.equal(t.starts(), 0);
  await clock.advance(1000);
  assert.equal(t.starts(), 1);
});

test('never starts a second run while one is in flight, even past the interval', async () => {
  const clock = createClock();
  const t = createTask();
  const runner = new SequentialRunner(t.task, clock.timers);
  runner.startAuto(5000, 0);
  await clock.advance(0);
  assert.equal(t.starts(), 1);
  await clock.advance(20000);
  assert.equal(t.starts(), 1, 'interval elapsed several times but the task was still running');
  await t.finish();
  await clock.advance(0);
  assert.equal(t.starts(), 2, 'the next run starts right after the slow one finishes');
});

test('schedules the next auto run at interval minus the time the last run took', async () => {
  const clock = createClock();
  const t = createTask();
  const runner = new SequentialRunner(t.task, clock.timers);
  runner.startAuto(5000, 0);
  await clock.advance(0);
  await clock.advance(2000);
  await t.finish();
  await clock.advance(2999);
  assert.equal(t.starts(), 1);
  await clock.advance(1);
  assert.equal(t.starts(), 2);
});

test('a manual request during a run is coalesced into exactly one follow-up run', async () => {
  const clock = createClock();
  const t = createTask();
  const runner = new SequentialRunner(t.task, clock.timers);
  runner.requestRun(0);
  await flush();
  assert.equal(t.starts(), 1);
  runner.requestRun(0);
  runner.requestRun(0);
  runner.requestRun(0);
  assert.equal(t.starts(), 1);
  await t.finish();
  await clock.advance(0);
  assert.equal(t.starts(), 2);
  await t.finish();
  await clock.advance(10000);
  assert.equal(t.starts(), 2, 'no auto loop, so nothing else runs');
});

test('a manual request inside the minimum gap is delayed, not dropped', async () => {
  const clock = createClock();
  const t = createTask();
  const runner = new SequentialRunner(t.task, clock.timers);
  runner.requestRun(3000);
  await flush();
  await t.finish();
  await clock.advance(1000);
  runner.requestRun(3000);
  await flush();
  assert.equal(t.starts(), 1);
  await clock.advance(2000);
  assert.equal(t.starts(), 2);
});

test('a task result with nextDelayMs overrides the auto interval (retry)', async () => {
  const clock = createClock();
  const t = createTask();
  const runner = new SequentialRunner(t.task, clock.timers);
  runner.startAuto(5000, 0);
  await clock.advance(0);
  await t.finish({ nextDelayMs: 1000 });
  await clock.advance(999);
  assert.equal(t.starts(), 1);
  await clock.advance(1);
  assert.equal(t.starts(), 2);
});

test('retry delay also applies without the auto loop', async () => {
  const clock = createClock();
  const t = createTask();
  const runner = new SequentialRunner(t.task, clock.timers);
  runner.requestRun(0);
  await flush();
  await t.finish({ nextDelayMs: 5000 });
  await clock.advance(5000);
  assert.equal(t.starts(), 2);
});

test('stop() cancels the scheduled run and pending requests but lets the in-flight run finish', async () => {
  const clock = createClock();
  const t = createTask();
  const runner = new SequentialRunner(t.task, clock.timers);
  runner.startAuto(5000, 0);
  await clock.advance(0);
  runner.requestRun(0);
  runner.stop();
  await t.finish();
  await clock.advance(60000);
  assert.equal(t.starts(), 1);
  assert.equal(clock.pendingCount(), 0);
});

test('a task that throws does not break the loop', async () => {
  const clock = createClock();
  let calls = 0;
  const runner = new SequentialRunner(async () => {
    calls += 1;
    throw new Error('boom');
  }, clock.timers);
  runner.startAuto(1000, 0);
  await clock.advance(0);
  await clock.advance(1000);
  assert.equal(calls, 2);
  assert.equal(runner.isRunning(), false);
});

test('stopAuto() ends the loop without cancelling the retry of the current run', async () => {
  const clock = createClock();
  const t = createTask();
  const runner = new SequentialRunner(t.task, clock.timers);
  runner.startAuto(5000, 0);
  await clock.advance(0);
  runner.stopAuto();
  await t.finish();
  await clock.advance(60000);
  assert.equal(t.starts(), 1);
});

test('with gapAfterRun, the next auto run waits the whole interval after the last run finished', async () => {
  const clock = createClock();
  const t = createTask();
  const runner = new SequentialRunner(t.task, clock.timers);
  runner.startAuto(10000, 0, { gapAfterRun: true });
  await clock.advance(0);
  await clock.advance(3000); // the caption takes 3 s
  await t.finish();
  await clock.advance(9999);
  assert.equal(t.starts(), 1, 'still reading time left');
  await clock.advance(1);
  assert.equal(t.starts(), 2);
});

test('with gapAfterRun, a slow run still gets the full gap after it', async () => {
  const clock = createClock();
  const t = createTask();
  const runner = new SequentialRunner(t.task, clock.timers);
  runner.startAuto(10000, 0, { gapAfterRun: true });
  await clock.advance(0);
  await clock.advance(25000); // slower than the interval
  await t.finish();
  await clock.advance(9999);
  assert.equal(t.starts(), 1);
  await clock.advance(1);
  assert.equal(t.starts(), 2);
});

test('startAuto again replaces the interval and restarts the wait', async () => {
  const clock = createClock();
  const t = createTask();
  const runner = new SequentialRunner(t.task, clock.timers);
  runner.startAuto(5000, 5000);
  await clock.advance(3000);
  runner.startAuto(20000, 20000, { gapAfterRun: true });
  await clock.advance(5000);
  assert.equal(t.starts(), 0, 'the old 5 s timer was replaced');
  await clock.advance(15000);
  assert.equal(t.starts(), 1);
});
