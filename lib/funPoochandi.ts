/**
 * FUN, removable: when a caption describes a bearded man in rectangular or wayfarer glasses sitting
 * in a chair, the caption also says he is Pooochandi, highlighted.
 *
 * To remove it: delete this file, components/FunPoochandi.tsx and tests/funPoochandi.test.mjs,
 * then the two lines marked "FUN: Pooochandi" in components/CaptionHistory.tsx.
 * To switch it off without removing it: set POOCHANDI_ENABLED to false.
 */
export const POOCHANDI_ENABLED = true;
export const POOCHANDI_TEXT = 'He is Pooochandi!';

const MAN = /\b(man|guy|gentleman|he|his|him)\b/i;
const BEARD = /\b(beard|bearded|stubble|goatee|facial hair)\b/i;
const NO_BEARD = /\b(clean[- ]shaven|beardless|no (beard|facial hair)|without (a beard|facial hair)|not (have|has) a beard)\b/i;

const SHAPE = '(rectangular|rectangle|wayfarers?)';
const EYEWEAR = '(glasses|eyeglasses|spectacles|frames?|eyewear)';
/** "rectangular black-framed glasses", "wayfarer-style glasses", "rectangular frames". */
const SHAPE_THEN_EYEWEAR = new RegExp(`\\b${SHAPE}\\b[^.!?]{0,25}?\\b${EYEWEAR}\\b`, 'i');
/** "glasses that are rectangular in shape", but not "glasses … at a rectangular table". */
const EYEWEAR_THEN_SHAPE = new RegExp(`\\b${EYEWEAR}\\b[^.!?]{0,25}?\\b${SHAPE}(\\s+in shape|[- ]?shaped)\\b`, 'i');

/** Sitting and the chair in the same sentence: "sitting in an office chair", "seated on a chair". */
const SITTING_IN_CHAIR = /\b(sitting|sits|sat|seated)\b[^.!?]{0,40}?\b(chair|armchair)s?\b/i;

/** Whether the caption describes Pooochandi. */
export const isPoochandi = (caption: string): boolean =>
  POOCHANDI_ENABLED &&
  MAN.test(caption) &&
  BEARD.test(caption) &&
  !NO_BEARD.test(caption) &&
  (SHAPE_THEN_EYEWEAR.test(caption) || EYEWEAR_THEN_SHAPE.test(caption)) &&
  SITTING_IN_CHAIR.test(caption);
