import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_MATCHES_PER_PIN,
  addMatch,
  commonTerms,
  matchPins,
  parsePins,
  pinContextDocs,
  pinKey,
  pinTitle,
  removePin,
  replacePinText,
  togglePin
} from '../lib/pins.ts';

const pin = (text, extra = {}) => ({ id: `p-${text.length}`, prompt: 'Describe', text, time: 1000, pinnedAt: 2000, ...extra });

test('togglePin pins a response once and unpins it on the second toggle', () => {
  const item = { prompt: 'Describe', text: 'A man in a red jacket.', time: 1000 };
  const pinned = togglePin([], item, 5000);
  assert.equal(pinned.length, 1);
  assert.equal(pinned[0].text, item.text);
  assert.equal(pinned[0].pinnedAt, 5000);
  assert.deepEqual(togglePin(pinned, item, 6000), []);
});

test('togglePin puts the newest pin first', () => {
  let pins = togglePin([], { prompt: 'p', text: 'first', time: 1 }, 10);
  pins = togglePin(pins, { prompt: 'p', text: 'second', time: 2 }, 20);
  assert.deepEqual(
    pins.map((p) => p.text),
    ['second', 'first']
  );
});

test('pinTitle is the first sentence of the answer, shortened', () => {
  assert.equal(pinTitle('A man in a red jacket walks past. He carries a bag.'), 'A man in a red jacket walks past.');
  const long = pinTitle(`A ${'very '.repeat(40)}long sentence.`);
  assert.ok(long.length <= 70 && long.endsWith('…'));
});

test('matchPins matches a caption that shares the pin’s distinctive words', () => {
  const pins = [pin('A man in a red jacket carries a black bag near the door.')];
  const found = matchPins('Someone wearing a red jacket walks by with a black bag.', 'Describe', pins, new Set());
  assert.equal(found.length, 1);
  assert.deepEqual(found[0].matched, ['red', 'jacket', 'black', 'bag']);
});

test('matchPins ignores everyday words such as man, person and desk', () => {
  const pins = [pin('A man sits at a desk in a room.')];
  assert.deepEqual(matchPins('A man is sitting at the desk in the room.', 'Describe', pins, new Set()), []);
});

test('matchPins needs more than one shared word', () => {
  const pins = [pin('A man in a red jacket carries a black bag.')];
  assert.deepEqual(matchPins('A red car is parked outside.', 'Describe', pins, new Set()), []);
});

test('matchPins skips words that are common in this session', () => {
  const pins = [pin('A woman with a laptop and a coffee mug.')];
  const common = new Set(['laptop', 'coffee', 'mug']);
  assert.deepEqual(matchPins('A laptop and a coffee mug on the table.', 'Describe', pins, common), []);
});

test('matchPins never matches the pinned response with itself', () => {
  const text = 'A man in a red jacket carries a black bag.';
  assert.deepEqual(matchPins(text, 'Describe', [pin(text)], new Set()), []);
});

test('matchPins shows matched words as written, not as stems', () => {
  const pins = [pin('A person wearing glasses and white sneakers.')];
  const found = matchPins('Someone with glasses and white sneakers stands there.', 'Describe', pins, new Set());
  assert.deepEqual(found[0].matched, ['glasses', 'white', 'sneakers']);
});

test('commonTerms finds words used in most captions of a long enough session', () => {
  const answers = ['A laptop on a desk.', 'A laptop and a mug.', 'The laptop is open.', 'A laptop, a phone.', 'A red cup.'];
  const common = commonTerms(answers);
  assert.ok(common.has('laptop'));
  assert.ok(!common.has('cup'));
  assert.equal(commonTerms(answers.slice(0, 2)).size, 0, 'too few captions to tell');
});

test('addMatch adds newest first and skips the same caption matching the same pin again', () => {
  const m = (text, time) => ({ pinId: 'a', prompt: 'p', text, time, matched: ['red'] });
  let matches = addMatch([], m('one', 1));
  matches = addMatch(matches, m('two', 2));
  assert.equal(addMatch(matches, m('two', 3)), matches, 'unchanged array when nothing new');
  assert.deepEqual(
    matches.map((x) => x.text),
    ['two', 'one']
  );
});

test('addMatch keeps at most MAX_MATCHES_PER_PIN per pin', () => {
  let matches = [];
  for (let i = 0; i < MAX_MATCHES_PER_PIN + 5; i++) {
    matches = addMatch(matches, { pinId: 'a', prompt: 'p', text: `t${i}`, time: i, matched: [] });
  }
  matches = addMatch(matches, { pinId: 'b', prompt: 'p', text: 'other', time: 999, matched: [] });
  assert.equal(matches.filter((x) => x.pinId === 'a').length, MAX_MATCHES_PER_PIN);
  assert.equal(matches.filter((x) => x.pinId === 'b').length, 1);
});

test('removePin drops the pin and its matches', () => {
  const pins = [pin('one', { id: 'a' }), pin('two', { id: 'b' })];
  const matches = [
    { pinId: 'a', prompt: 'p', text: 'x', time: 1, matched: [] },
    { pinId: 'b', prompt: 'p', text: 'y', time: 2, matched: [] }
  ];
  const result = removePin(pins, matches, 'a');
  assert.deepEqual(
    result.pins.map((p) => p.id),
    ['b']
  );
  assert.deepEqual(
    result.matches.map((m) => m.pinId),
    ['b']
  );
});

test('replacePinText follows a pinned caption that got detail added', () => {
  const pins = [pin('old text', { id: 'a' })];
  assert.equal(replacePinText(pins, 'Describe', 'old text', 'new text')[0].text, 'new text');
  assert.equal(replacePinText(pins, 'Describe', 'nothing', 'new'), pins);
});

test('parsePins keeps valid pins only and survives bad storage', () => {
  assert.deepEqual(parsePins(null), []);
  assert.deepEqual(parsePins('not json'), []);
  assert.deepEqual(parsePins('{"a":1}'), []);
  const good = pin('A red jacket.');
  assert.deepEqual(parsePins(JSON.stringify([good, { id: 1 }, null])), [good]);
});

test('pinContextDocs gives the answers of pins from other prompts', () => {
  const pins = [pin('A red jacket.', { prompt: 'Describe' }), pin('Is anyone there?', { prompt: 'Who is there?' })];
  const docs = pinContextDocs(pins, 'Who is there?');
  assert.deepEqual(
    docs.map((d) => d.text),
    ['A red jacket.']
  );
});

test('pinKey is unique per prompt and text', () => {
  assert.notEqual(pinKey('a', 'b c'), pinKey('a b', 'c'));
});
