import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MARK_KINDS, markKinds, markText } from '../lib/textMarks.ts';

const VOCAB = ['glass', 'cup', 'phone', 'knife', 'laptop'];

/** The marked words, as "kind:text", in order. */
const marks = (text, vocabulary = VOCAB) =>
  markText(text, vocabulary)
    .filter((segment) => segment.kind)
    .map((segment) => `${segment.kind}:${segment.text}`);

test('segments always join back to the original text', () => {
  const text = 'A knife lies next to a cup. Remember the meeting at 3:30 PM! Caution: wet floor.';
  assert.equal(
    markText(text, VOCAB)
      .map((segment) => segment.text)
      .join(''),
    text
  );
});

test('empty text gives no segments and plain text gives one plain segment', () => {
  assert.deepEqual(markText('', VOCAB), []);
  assert.deepEqual(markText('A quiet room.', VOCAB), [{ text: 'A quiet room.', kind: null }]);
});

test('hazards are risky', () => {
  assert.deepEqual(marks('Smoke rises from a pan and there is broken glass on the wet floor.'), [
    'risky:Smoke',
    'risky:broken glass',
    'risky:wet floor'
  ]);
  assert.deepEqual(marks('A sharp knife and exposed wires.'), ['risky:sharp knife', 'risky:exposed wires']);
});

test('a hazard the caption says is absent is not marked', () => {
  assert.deepEqual(marks('There is nothing dangerous here.'), []);
  assert.deepEqual(marks("I can't see any fire or smoke."), []);
  assert.deepEqual(marks('The desk has no sharp edges, but a knife sits by the sink.'), ['risky:knife']);
});

test('times, dates and to-do words are reminders', () => {
  assert.deepEqual(marks('A sticky note says the rent is due by Friday.'), [
    'reminder:sticky note',
    'reminder:due by',
    'reminder:Friday'
  ]);
  assert.deepEqual(marks('The clock shows 3:30 PM and the calendar says December 15.'), [
    'reminder:3:30 PM',
    'reminder:calendar',
    'reminder:December 15'
  ]);
  assert.deepEqual(marks('Pick up at 10 am tomorrow.'), ['reminder:10 am', 'reminder:tomorrow']);
  assert.deepEqual(marks('A 3-seat sofa.'), []);
});

test("don't forget is a reminder, not important", () => {
  assert.deepEqual(marks("Don't forget the appointment."), ["reminder:Don't forget", 'reminder:appointment']);
  assert.deepEqual(marks('Do not forget it.'), ['reminder:Do not forget']);
});

test('warnings and emphasis are important', () => {
  assert.deepEqual(marks('A sign reads CAUTION and another says do not enter. This is urgent.'), [
    'important:CAUTION',
    'important:do not enter',
    'important:urgent'
  ]);
  assert.deepEqual(marks('An emergency exit sign is above the door.'), ['important:emergency exit sign']);
});

test('known objects are found', () => {
  assert.deepEqual(marks('A person holds a phone over a laptop.'), ['found:phone', 'found:laptop']);
});

test('a risky phrase wins over a found object inside it', () => {
  assert.deepEqual(marks('Broken glass near a cup.'), ['risky:Broken glass', 'found:cup']);
  assert.deepEqual(marks('A knife.'), ['risky:knife']);
});

test('words inside other words are not marked', () => {
  assert.deepEqual(marks('A firefly lamp and a cupboard.'), []);
});

test('markKinds lists the kinds present in priority order', () => {
  assert.deepEqual(MARK_KINDS, ['risky', 'reminder', 'important', 'found']);
  assert.deepEqual(markKinds('A phone. Caution. A knife.', VOCAB), ['risky', 'important', 'found']);
  assert.deepEqual(markKinds('A quiet room.', VOCAB), []);
});

test('a negation carries across a list', () => {
  assert.deepEqual(marks('No visible hazards, knives, or sharp objects.'), []);
});

test('everyday phrases with hazard words are not risky', () => {
  for (const text of [
    'Blades of grass by the path.',
    'Pine needles on the ground.',
    'A blood orange and a blood pressure monitor.',
    'A toy gun, a water gun, a glue gun and a staple gun.',
    'A fire truck passes the fire station.',
    'A burning candle on the table.'
  ]) {
    assert.deepEqual(marks(text), [], text);
  }
});

test('everyday words are not reminders or important', () => {
  for (const text of [
    'I remember seeing this room before.',
    'The weather today is clear.',
    'A meeting room with a long table.',
    'He may 5 times wave.',
    'Fill it 3/4 full.',
    'A dog stands at attention.'
  ]) {
    assert.deepEqual(marks(text), [], text);
  }
  assert.deepEqual(marks('Remember to buy milk on May 5.'), ['reminder:Remember to', 'reminder:May 5']);
  assert.deepEqual(marks('Due date 12/15/2026.'), ['reminder:Due date', 'reminder:12/15/2026']);
});

test('dotted times keep both dots', () => {
  assert.deepEqual(marks('Open at 10 a.m. Closed at 6 pm.'), ['reminder:10 a.m.', 'reminder:6 pm']);
});

test('kinds limits which marks are made, so found objects keep their mark', () => {
  assert.deepEqual(
    markText('An exposed wire by a phone.', ['wire', 'phone'], { kinds: ['found'] })
      .filter((segment) => segment.kind)
      .map((segment) => `${segment.kind}:${segment.text}`),
    ['found:wire', 'found:phone']
  );
  assert.deepEqual(markKinds('A knife and a phone.', VOCAB, { kinds: ['found'] }), ['found']);
});

test('an empty vocabulary entry is ignored', () => {
  assert.deepEqual(marks('A cup.', ['', 'cup']), ['found:cup']);
});
