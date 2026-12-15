// FUN, removable: tests for lib/funPoochandi.ts. Delete this file together with that one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isPoochandi } from '../lib/funPoochandi.ts';

test('a bearded man in rectangular glasses sitting in a chair is Pooochandi', () => {
  assert.equal(
    isPoochandi('A man with a short beard is sitting in an office chair. He is wearing rectangular black-framed glasses.'),
    true
  );
});

test('wayfarer glasses count too', () => {
  assert.equal(isPoochandi('The bearded man, seated on a chair, wears wayfarer-style glasses.'), true);
});

test('the frame shape may come after the glasses', () => {
  assert.equal(
    isPoochandi('The man is seated on a chair. He has a beard, and his glasses have rectangular frames.'),
    true
  );
});

test('no beard, no Pooochandi', () => {
  assert.equal(isPoochandi('A man is sitting in a chair, wearing rectangular glasses.'), false);
  assert.equal(isPoochandi('A man with no beard sits in a chair wearing rectangular glasses.'), false);
  assert.equal(isPoochandi('A clean-shaven man with a beard-like shadow sits in a chair in rectangular glasses.'), false);
});

test('round glasses do not count', () => {
  assert.equal(isPoochandi('A bearded man sitting in a chair wears round glasses.'), false);
});

test('a rectangular table is not a rectangular frame', () => {
  assert.equal(isPoochandi('A bearded man wearing glasses is sitting in a chair at a rectangular table.'), false);
});

test('he has to be sitting in a chair', () => {
  assert.equal(isPoochandi('A bearded man with rectangular glasses is standing next to a chair.'), false);
  assert.equal(isPoochandi('A bearded man with rectangular glasses is sitting on the floor.'), false);
});

test('no man, no Pooochandi', () => {
  assert.equal(isPoochandi('An empty chair next to a desk with rectangular glasses on it.'), false);
});
