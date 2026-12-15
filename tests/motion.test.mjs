import test from 'node:test';
import assert from 'node:assert/strict';
import { MOTION_HEIGHT, MOTION_WIDTH, MotionDetector, changedShare, toGrayscale } from '../lib/motion.ts';

const SIZE = MOTION_WIDTH * MOTION_HEIGHT;

/** A flat grey frame with an optional bright block at (x, y) of the given size. */
const frame = ({ base = 100, block = null } = {}) => {
  const out = new Uint8Array(SIZE).fill(base);
  if (block) {
    for (let y = block.y; y < block.y + block.size; y++) {
      for (let x = block.x; x < block.x + block.size; x++) out[y * MOTION_WIDTH + x] = block.value ?? 220;
    }
  }
  return out;
};

test('toGrayscale turns RGBA pixels into brightness values', () => {
  const rgba = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255]);
  const gray = toGrayscale(rgba, new Uint8Array(3));
  assert.deepEqual([...gray], [255, 0, 76]);
});

test('changedShare is 0 for the same frame and for camera noise', () => {
  const a = frame();
  assert.equal(changedShare(a, frame()), 0);
  const noisy = frame().map((v, i) => v + ((i * 7) % 21) - 10); // ±10
  assert.equal(changedShare(a, noisy), 0);
});

test('changedShare ignores the whole picture getting brighter (auto-exposure, lights)', () => {
  assert.equal(changedShare(frame({ base: 100 }), frame({ base: 150 })), 0);
});

test('changedShare counts the pixels that really changed', () => {
  const share = changedShare(frame(), frame({ block: { x: 10, y: 10, size: 10 } }));
  assert.ok(Math.abs(share - 100 / SIZE) < 0.002, String(share));
});

test('the detector reports a change before anything was sent, so lock mode starts with a picture', () => {
  assert.equal(new MotionDetector().hasChanged(frame()), true);
});

test('the detector stays quiet for a still scene and fires when something moves', () => {
  const detector = new MotionDetector();
  detector.markSent(frame());
  assert.equal(detector.hasChanged(frame()), false, 'still scene');
  assert.equal(detector.hasChanged(frame({ block: { x: 0, y: 0, size: 4 } })), false, 'a speck is not a change');
  assert.equal(detector.hasChanged(frame({ block: { x: 20, y: 15, size: 10 } })), true, 'a hand-sized change');
});

test('changes are measured against the last picture sent, not the previous check', () => {
  const detector = new MotionDetector();
  detector.markSent(frame());
  const moved = frame({ block: { x: 20, y: 15, size: 10 } });
  assert.equal(detector.hasChanged(moved), true);
  assert.equal(detector.hasChanged(moved), true, 'still changed until a new picture is sent');
  detector.markSent(moved);
  assert.equal(detector.hasChanged(moved), false);
});

test('markSent keeps its own copy, so a reused buffer does not move the reference', () => {
  const detector = new MotionDetector();
  const buffer = frame();
  detector.markSent(buffer);
  buffer.set(frame({ block: { x: 20, y: 15, size: 10 } }));
  assert.equal(detector.hasChanged(buffer), true);
});

test('reset forgets the reference, so the next check counts as a change', () => {
  const detector = new MotionDetector();
  detector.markSent(frame());
  detector.reset();
  assert.equal(detector.hasChanged(frame()), true);
});

test('changeSince reports how much changed since the last picture sent (1 before any)', () => {
  const detector = new MotionDetector();
  assert.equal(detector.changeSince(frame()), 1);
  detector.markSent(frame());
  assert.equal(detector.changeSince(frame()), 0);
  const share = detector.changeSince(frame({ block: { x: 20, y: 15, size: 10 } }));
  assert.ok(Math.abs(share - 100 / SIZE) < 0.002, String(share));
});

test('decideMotion: when a picture can be sent, a change sends one now', async () => {
  const { decideMotion } = await import('../lib/motion.ts');
  assert.equal(decideMotion(0.05, true, null), 'send-now');
  assert.equal(decideMotion(0.005, true, null), 'idle');
});

test('decideMotion: a change during the wait is kept as a snapshot of that moment', async () => {
  const { decideMotion } = await import('../lib/motion.ts');
  assert.equal(decideMotion(0.05, false, null), 'snapshot');
  assert.equal(decideMotion(0.005, false, null), 'idle', 'no change, no snapshot');
});

test('decideMotion: a clearly bigger change replaces the snapshot, a smaller one does not', async () => {
  const { decideMotion } = await import('../lib/motion.ts');
  assert.equal(decideMotion(0.2, false, 0.05), 'snapshot');
  assert.equal(decideMotion(0.05, false, 0.2), 'idle');
  assert.equal(decideMotion(0.052, false, 0.05), 'idle', 'not re-encoded for a tiny difference');
});

test('decideMotion: after the wait the snapshot is sent, even if the scene went back to normal (someone walked past)', async () => {
  const { decideMotion } = await import('../lib/motion.ts');
  assert.equal(decideMotion(0, true, 0.2), 'send-pending');
  assert.equal(decideMotion(0.3, true, 0.2), 'send-pending');
});

test('rotatedSize swaps width and height for a quarter turn', async () => {
  const { rotatedSize } = await import('../lib/frameCapture.ts');
  assert.deepEqual(rotatedSize(640, 480, 0), { width: 640, height: 480 });
  assert.deepEqual(rotatedSize(640, 480, 90), { width: 480, height: 640 });
  assert.deepEqual(rotatedSize(640, 480, 180), { width: 640, height: 480 });
  assert.deepEqual(rotatedSize(640, 480, 270), { width: 480, height: 640 });
});

test('videoTransform mirrors and turns the preview, swapping its box for a quarter turn', async () => {
  const { videoTransform } = await import('../lib/frameCapture.ts');
  assert.deepEqual(videoTransform(0, true), { sideways: false, transform: 'scaleX(-1)' });
  assert.deepEqual(videoTransform(0, false), { sideways: false, transform: 'none' });
  assert.deepEqual(videoTransform(180, false), { sideways: false, transform: 'rotate(180deg)' });
  assert.deepEqual(videoTransform(90, true), { sideways: true, transform: 'translate(-50%, -50%) scaleX(-1) rotate(90deg)' });
  assert.deepEqual(videoTransform(270, false), { sideways: true, transform: 'translate(-50%, -50%) rotate(270deg)' });
});
