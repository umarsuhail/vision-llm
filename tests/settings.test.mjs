import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, parseSettings } from '../lib/settings.ts';

test('parseSettings returns defaults for missing or corrupt storage', () => {
  assert.deepEqual(parseSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(parseSettings('{not json'), DEFAULT_SETTINGS);
  assert.deepEqual(parseSettings('[1,2]'), DEFAULT_SETTINGS);
});

test('parseSettings keeps valid values and replaces invalid ones field by field', () => {
  assert.deepEqual(
    parseSettings(JSON.stringify({ viewMode: 'insights', showTextControls: false, useSceneContext: 'yes', fontScale: 9 })),
    { viewMode: 'insights', showTextControls: false, useSceneContext: true, chipAction: 'highlight', colourMarks: true, lockIntervalSeconds: 0, defaultPrompt: DEFAULT_SETTINGS.defaultPrompt, voiceInput: false, readingSeconds: -1, cameraEnabled: true, cameraDeviceId: '', cameraMirror: true, cameraRotation: 0, fontScale: 1 }
  );
  assert.equal(parseSettings(JSON.stringify({ viewMode: 'fullscreen' })).viewMode, 'standard');
  assert.equal(parseSettings(JSON.stringify({ fontScale: 1.2 })).fontScale, 1.2);
});

test('chip action defaults to highlight, so nothing changes until it is picked', () => {
  assert.equal(DEFAULT_SETTINGS.chipAction, 'highlight');
  assert.equal(parseSettings(JSON.stringify({ chipAction: 'ask' })).chipAction, 'ask');
  assert.equal(parseSettings(JSON.stringify({ chipAction: 'elaborate' })).chipAction, 'elaborate');
  assert.equal(parseSettings(JSON.stringify({ chipAction: 'rewrite' })).chipAction, 'elaborate', 'the old "rewrite" choice carries over');
  assert.equal(parseSettings(JSON.stringify({ chipAction: 'delete-everything' })).chipAction, 'highlight');
});

test('lock interval defaults to automatic (0) and only accepts the offered choices', () => {
  assert.equal(DEFAULT_SETTINGS.lockIntervalSeconds, 0);
  assert.equal(parseSettings(JSON.stringify({ lockIntervalSeconds: 30 })).lockIntervalSeconds, 30);
  assert.equal(parseSettings(JSON.stringify({ lockIntervalSeconds: 7 })).lockIntervalSeconds, 0);
  assert.equal(parseSettings(JSON.stringify({ lockIntervalSeconds: '60' })).lockIntervalSeconds, 0);
});

test('formatWait shows seconds, or whole minutes', async () => {
  const { formatWait } = await import('../lib/settings.ts');
  assert.equal(formatWait(10), '10 s');
  assert.equal(formatWait(30), '30 s');
  assert.equal(formatWait(60), '1 min');
});

test('the default prompt starts as the built-in one and keeps what the user saved', async () => {
  const { BUILT_IN_DEFAULT_PROMPT } = await import('../lib/settings.ts');
  assert.equal(DEFAULT_SETTINGS.defaultPrompt, BUILT_IN_DEFAULT_PROMPT);
  assert.equal(
    parseSettings(JSON.stringify({ defaultPrompt: '  Is anyone in danger?  ' })).defaultPrompt,
    'Is anyone in danger?'
  );
});

test('an empty, missing or broken default prompt falls back to the built-in one', async () => {
  const { BUILT_IN_DEFAULT_PROMPT } = await import('../lib/settings.ts');
  for (const value of ['', '   ', 42, null, 'x'.repeat(1001)]) {
    assert.equal(parseSettings(JSON.stringify({ defaultPrompt: value })).defaultPrompt, BUILT_IN_DEFAULT_PROMPT, String(value).slice(0, 20));
  }
});

test('voice input is off by default and can be switched on', () => {
  assert.equal(DEFAULT_SETTINGS.voiceInput, false);
  assert.equal(parseSettings(JSON.stringify({ voiceInput: true })).voiceInput, true);
  assert.equal(parseSettings(JSON.stringify({ voiceInput: 'yes' })).voiceInput, false);
});

test('reading time defaults to Auto and only accepts the offered choices', async () => {
  const { READING_TIME_CHOICES } = await import('../lib/settings.ts');
  assert.equal(DEFAULT_SETTINGS.readingSeconds, -1, 'Auto: from the length of the description');
  assert.equal(parseSettings(JSON.stringify({ readingSeconds: 8 })).readingSeconds, -1, 'the old default becomes Auto');
  assert.equal(parseSettings(JSON.stringify({ readingSeconds: -1 })).readingSeconds, -1);
  assert.deepEqual(READING_TIME_CHOICES, [-1, 0, 3, 5, 10, 15]);
  assert.equal(parseSettings(JSON.stringify({ readingSeconds: 0 })).readingSeconds, 0);
  assert.equal(parseSettings(JSON.stringify({ readingSeconds: 15 })).readingSeconds, 15);
  assert.equal(parseSettings(JSON.stringify({ readingSeconds: 4 })).readingSeconds, -1);
  assert.equal(parseSettings(JSON.stringify({ readingSeconds: '5' })).readingSeconds, -1);
});

test('camera settings default to how the app has always behaved', () => {
  assert.equal(DEFAULT_SETTINGS.cameraEnabled, true);
  assert.equal(DEFAULT_SETTINGS.cameraDeviceId, '', 'the browser default camera');
  assert.equal(DEFAULT_SETTINGS.cameraMirror, true, 'the preview was always mirrored');
  assert.equal(DEFAULT_SETTINGS.cameraRotation, 0);
});

test('camera settings keep valid values and drop broken ones', () => {
  const s = parseSettings(JSON.stringify({ cameraEnabled: false, cameraDeviceId: 'abc123', cameraMirror: false, cameraRotation: 270 }));
  assert.deepEqual([s.cameraEnabled, s.cameraDeviceId, s.cameraMirror, s.cameraRotation], [false, 'abc123', false, 270]);
  const bad = parseSettings(JSON.stringify({ cameraEnabled: 'no', cameraDeviceId: 42, cameraMirror: 1, cameraRotation: 45 }));
  assert.deepEqual([bad.cameraEnabled, bad.cameraDeviceId, bad.cameraMirror, bad.cameraRotation], [true, '', true, 0]);
});

test('colour marks are on by default and can be switched off', () => {
  assert.equal(DEFAULT_SETTINGS.colourMarks, true);
  assert.equal(parseSettings(JSON.stringify({ colourMarks: false })).colourMarks, false);
  assert.equal(parseSettings(JSON.stringify({ colourMarks: 'no' })).colourMarks, true);
});
