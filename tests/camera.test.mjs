import test from 'node:test';
import assert from 'node:assert/strict';

/** Installs a fake browser camera API; `devices` maps deviceId to how opening it behaves. */
const fakeBrowser = ({ devices = {}, defaultOk = true, list = [] } = {}) => {
  const calls = [];
  Object.defineProperty(globalThis, 'window', { value: { innerWidth: 1280, innerHeight: 720 }, configurable: true });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async ({ video }) => {
          const id = video?.deviceId?.exact ?? '';
          calls.push(id || 'default');
          if (id) {
            const behaviour = devices[id];
            if (behaviour === 'ok') return { id };
            const error = new Error(behaviour ?? 'missing');
            error.name = behaviour === 'denied' ? 'NotAllowedError' : 'OverconstrainedError';
            throw error;
          }
          if (defaultOk) return { id: 'default' };
          const error = new Error('no camera');
          error.name = 'NotFoundError';
          throw error;
        },
        enumerateDevices: async () => list
      }
    }
  });
  return calls;
};

const load = () => import(`../lib/camera.ts?${Math.random()}`);

test('opens the chosen camera when it is there', async () => {
  fakeBrowser({ devices: { usb: 'ok' } });
  const { openCamera } = await load();
  const result = await openCamera('usb');
  assert.deepEqual(result, { stream: { id: 'usb' }, fellBack: false });
});

test('falls back to the default camera when the chosen one is gone (unplugged)', async () => {
  const calls = fakeBrowser({ devices: {} });
  const { openCamera } = await load();
  const result = await openCamera('unplugged');
  assert.deepEqual(result, { stream: { id: 'default' }, fellBack: true });
  assert.equal(calls.at(-1), 'default');
});

test('does not try another camera when permission was refused', async () => {
  const calls = fakeBrowser({ devices: { usb: 'denied' } });
  const { openCamera } = await load();
  await assert.rejects(openCamera('usb'), { name: 'NotAllowedError' });
  assert.ok(!calls.includes('default'));
});

test('with no camera chosen, the default camera is used', async () => {
  fakeBrowser();
  const { openCamera } = await load();
  assert.deepEqual(await openCamera(''), { stream: { id: 'default' }, fellBack: false });
});

test('lists only cameras, naming unnamed ones', async () => {
  fakeBrowser({
    list: [
      { kind: 'audioinput', deviceId: 'mic', label: 'Microphone' },
      { kind: 'videoinput', deviceId: 'a', label: 'Integrated Webcam' },
      { kind: 'videoinput', deviceId: 'b', label: '' }
    ]
  });
  const { listCameras } = await load();
  assert.deepEqual(await listCameras(), [
    { deviceId: 'a', label: 'Integrated Webcam' },
    { deviceId: 'b', label: 'Camera 2' }
  ]);
});
