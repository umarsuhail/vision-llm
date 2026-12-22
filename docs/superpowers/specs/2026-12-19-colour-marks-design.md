# Colour marks in captions: design

Approved by Umar on 2026-12-19 ("Build it").

## Intent
Captions can be long. A free, small text-analysis step next to the LLM marks the words that matter in colour, so the reader sees at a glance what is risky, what is a reminder, what is important and which objects were found.

## Goals
- Four kinds, one colour each: risky (red), reminder (blue), important (purple), found (amber, the existing known-object mark).
- Free and local: no model download, no extra model call, runs in the browser as the answer streams.
- A small legend under the current answer naming the colours that appear in it.
- A Settings switch, on by default. Off brings back today's look (amber object marks only).

## Non-goals
- No second model pass, no ML library, no server change.
- No change to chips, chip focus or prompt emphasis: those still take over when active.

## Anti-goals
- Marking a hazard that the caption says is absent ("nothing dangerous", "no knife").
- Breaking or slowing streaming captions.

## Approaches
1. Built-in word rules (picked): instant, free, predictable, unit-testable. Misses unusual wording.
2. Second pass through a small Ollama model: smarter, but one more model call per caption, slower and uneven output.
3. In-browser ML (zero-shot classifier): no server call, but a large model download on first load.

## Rules
- Overlaps: risky wins, then reminder, then important, then found.
- Risky words right after a negation in the same clause (no, not, nothing, without, never, n't) are not marked.
- Styling uses the app's own stylesheet (the app does not use native-kit).
