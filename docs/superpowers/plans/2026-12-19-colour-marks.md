# Colour marks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Mark risky, reminder, important and found words in captions in four colours.
**Architecture:** A pure rule module (`lib/textMarks.ts`) splits text into marked segments; `CaptionView` renders them and a legend; a setting (via a React context) limits marks to known objects when off.
**Tech Stack:** TypeScript, React 19, Next.js 16, node:test.
**Spec:** docs/superpowers/specs/2026-12-19-colour-marks-design.md

## Global Constraints
- No new dependencies.
- Commit messages and branch names are numbers only; features are described in RELEASE_NOTES.md.

## Review Focus
- "There is nothing dangerous here" marks no risky word.
- "Don't forget the meeting" is a reminder, not important.
- Clock times like "3:30 PM" and "10 am" are reminders; "a 3-seat sofa" is not.
- A known object inside a risky phrase ("broken glass") is shown red, not amber.
- Empty text and text with no matches give one plain segment (or none).

### Task 1: lib/textMarks.ts
**Files:** Create `lib/textMarks.ts`, Test `tests/textMarks.test.mjs`
**Produces:**
- `type MarkKind = 'risky' | 'reminder' | 'important' | 'found'`
- `type TextSegment = { text: string; kind: MarkKind | null }`
- `MARK_KINDS: readonly MarkKind[]` in priority order
- `markText(text: string, vocabulary?: readonly string[]): TextSegment[]` (segments join back to `text`)
- `markKinds(text: string, vocabulary?: readonly string[]): MarkKind[]` (kinds present, in priority order)
- Steps: failing tests for each Review Focus line and each kind; implement; run `npm test`; commit.

### Task 2: setting
**Files:** Modify `lib/settings.ts`, `tests/settings.test.mjs`
- `AppSettings.colourMarks: boolean`, default `true`, parsed as boolean else default. Test, implement, commit.

### Task 3: UI
**Files:** Modify `components/CaptionHistory.tsx`, `app/page.tsx`, `components/SettingsModal.tsx`, `app/globals.css`, `RELEASE_NOTES.md`
- CaptionView renders `markText` segments (found keeps `highlight-object`; others `text-mark mark-<kind>`), legend `caption-legend` on the current answer only.
- page: state + load/save + `ColourMarksContext` provider (off = found only, no legend); Settings switch "Colour highlights" in the Answers card.
- Verify: `npm test`; commit.
