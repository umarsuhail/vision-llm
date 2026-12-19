'use client';

import { Fragment, createContext, memo, useContext, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { Glyph } from '@/components/Glyph';
import type { GlyphName } from '@/components/Glyph';
import { AnimatePresence, m } from 'framer-motion';
import holdableObjects from '@/lib/holdableObjects';
import type { CaptionHistoryGroup, CaptionHistoryItem } from '@/lib/captionHistory';
import { chipVocabulary, extractKeyTerms, parseResponse, sentenceMentions, splitSentences, termRegex } from '@/lib/captionText';
import { hasTopicDetail, splitTopicDetails } from '@/lib/chipPrompts';
import { chipAsk, choicesFor } from '@/lib/chipTopics';
import type { ChipAsk } from '@/lib/chipTopics';
import type { KeyTerm } from '@/lib/captionText';
import { liveCaption } from '@/lib/liveCaption';
import { MARK_KINDS, markKinds, markText } from '@/lib/textMarks';
import type { MarkKind } from '@/lib/textMarks';
import type { ChipAction } from '@/lib/settings';
import { describePrompt, highlightTerms } from '@/lib/promptTitle';
import { pinKey, pinTitle } from '@/lib/pins';
import type { Pin, PinMatch } from '@/lib/pins';
import type { PromptTitle } from '@/lib/promptTitle';
import { FunPoochandi } from '@/components/FunPoochandi'; // FUN: Pooochandi (removable, see lib/funPoochandi.ts)

/** Known objects, without brand names that are everyday words ("nothing", "next"). */
const VOCABULARY = chipVocabulary(holdableObjects);

/** Wraps every match of `regex` (which must have one capture group around the whole match). */
const wrapMatches = (text: string, regex: RegExp | null, className: string): ReactNode => {
  if (!text || !regex) return text;
  regex.lastIndex = 0;
  return text.split(regex).map((part, index) =>
    index % 2 === 1 ? (
      <span key={`${part}-${index}`} className={className}>
        {part}
      </span>
    ) : (
      part
    )
  );
};

/** Colour marks (lib/textMarks.ts). Found keeps the known-object style the app always had. */
const MARK_CLASS: Record<MarkKind, string> = {
  risky: 'text-mark mark-risky',
  reminder: 'text-mark mark-reminder',
  important: 'text-mark mark-important',
  found: 'highlight-object'
};
const MARK_LABEL: Record<MarkKind, string> = {
  risky: 'Risky',
  reminder: 'Reminder',
  important: 'Important',
  found: 'Found'
};

/**
 * Settings → Colour highlights. On: all four kinds. Off: known objects only, as before colour marks.
 * A context, so every caption list follows the setting without passing it through each one.
 */
export const ColourMarksContext = createContext(true);
const ALL_KINDS: readonly MarkKind[] = MARK_KINDS;
const FOUND_ONLY: readonly MarkKind[] = ['found'];

/** Marks risky, reminder, important and found words in colour; the label is also in the tooltip. */
const renderMarks = (text: string, kinds: readonly MarkKind[]): ReactNode =>
  markText(text, VOCABULARY, { kinds }).map((segment, index) =>
    segment.kind ? (
      <span key={`${segment.kind}-${index}`} className={MARK_CLASS[segment.kind]} title={MARK_LABEL[segment.kind]}>
        {segment.text}
      </span>
    ) : (
      segment.text
    )
  );

/** termRegex has no capture group; split() needs one to keep the matched words. */
const focusRegex = (term: KeyTerm) => new RegExp(`(${termRegex(term).source})`, 'gi');

/** Marks every mention of a prompt's object or topic ("laptop", "hands or gestures") in its captions. */
const emphasisRegex = (highlight: string | null): RegExp | null => {
  const terms = highlightTerms(highlight);
  if (terms.length === 0) return null;
  return new RegExp(`(${terms.map((term) => `(?:${termRegex(term).source})`).join('|')})`, 'gi');
};

const PROMPT_ICON: Record<PromptTitle['kind'], GlyphName> = {
  object: 'magnifying-glass',
  focus: 'crosshairs',
  preset: 'tag',
  custom: 'pen'
};

/**
 * A prompt shown by its short title, with its object or topic highlighted ("About laptop",
 * "Condition · Laptop", "Hands or gestures"); the full prompt is in the tooltip and, unless `compact`, on a quiet line
 * underneath when the title alone would hide what was asked.
 */
export function PromptHeading({ prompt, compact = false }: { prompt: string; compact?: boolean }) {
  const title = useMemo(() => describePrompt(prompt), [prompt]);
  const showFull = !compact && (title.kind === 'focus' || title.kind === 'preset' || title.label !== prompt.trim());
  return (
    <span className={`prompt-heading kind-${title.kind}`} title={prompt}>
      <Glyph name={PROMPT_ICON[title.kind]} className="prompt-kind-icon" />
      <span className="prompt-heading-text">
        <span className="prompt-title">
          {title.lead && <span className="prompt-lead">{title.lead} </span>}
          {title.highlight ? <mark className="prompt-object">{title.label}</mark> : title.label}
        </span>
        {showFull && title.kind !== 'object' && <span className="prompt-full">{prompt}</span>}
      </span>
    </span>
  );
}

const CHIP_HINT: Record<Exclude<ChipAction, 'highlight'>, string> = {
  ask: 'Tap to ask the camera about:',
  elaborate: 'Tap to add detail about:'
};
const CHIP_ICON: Record<Exclude<ChipAction, 'highlight'>, GlyphName> = {
  ask: 'magnifying-glass',
  elaborate: 'plus'
};
const chipTitle = (action: Exclude<ChipAction, 'highlight'>, label: string) =>
  action === 'ask' ? `Ask the camera about the ${label}` : `Add detail about the ${label} under this caption`;

/**
 * One model response: title, the answer to show (the revised answer when the model revised
 * itself, with the initial answer behind an expander) and chips for the things it mentions.
 * What a chip does is the "Chip action" setting: highlight it here, or call `onChip`.
 */
export const CaptionView = memo(function CaptionView({
  text,
  streaming = false,
  showChips = false,
  chipAction = 'highlight',
  onChip,
  emphasis = null
}: {
  text: string;
  streaming?: boolean;
  /** Chips are shown on the current response only, to keep the history list calm. */
  showChips?: boolean;
  chipAction?: ChipAction;
  /** Called for the ask and add-detail chip actions, with the chip and the caption it belongs to. */
  onChip?: (ask: ChipAsk, caption: string) => void;
  /** The prompt's object or topic, marked wherever the caption mentions it. */
  emphasis?: string | null;
}) {
  const emphasisPattern = useMemo(() => emphasisRegex(emphasis), [emphasis]);
  const parsed = useMemo(() => parseResponse(text), [text]);
  // The caption, and the sections "Add detail" put under it (one per tapped topic).
  const { sentences, details } = useMemo(() => {
    const split = splitTopicDetails(parsed.answer);
    return {
      sentences: splitSentences(split.main),
      details: split.details.map((detail) => ({ label: detail.label, sentences: splitSentences(detail.text) }))
    };
  }, [parsed.answer]);
  // A refusal or a looped answer has no real objects in it, so it gets no chips.
  const terms = useMemo(
    () => (showChips && !parsed.unusable ? extractKeyTerms(parsed.answer, VOCABULARY) : []),
    [parsed.answer, parsed.unusable, showChips]
  );
  const markKindsShown = useContext(ColourMarksContext) ? ALL_KINDS : FOUND_ONLY;
  // The colour key, on the current response only, for the kinds its shown sentences use. None when
  // the setting is off, or when the prompt's object emphasis replaces the colour marks.
  const legend = useMemo(() => {
    if (!showChips || parsed.unusable || emphasisPattern || markKindsShown === FOUND_ONLY) return [];
    const present = new Set(
      [...sentences, ...details.flatMap((detail) => detail.sentences)].flatMap((sentence) =>
        markKinds(sentence, VOCABULARY)
      )
    );
    return MARK_KINDS.filter((kind) => present.has(kind));
  }, [showChips, parsed.unusable, emphasisPattern, markKindsShown, sentences, details]);
  const action = onChip && chipAction !== 'highlight' ? chipAction : null;
  /** The chip whose related choices are open (ask and add-detail actions). */
  const [openChoices, setOpenChoices] = useState<string | null>(null);
  const [focused, setFocused] = useState<KeyTerm | null>(null);
  const [showInitial, setShowInitial] = useState(false);
  const answerRef = useRef<HTMLDivElement>(null);

  // A chip can outlive its term while the answer is still streaming; treat that as no focus.
  const activeTerm = focused && terms.some((term) => term.label === focused.label) ? focused : null;
  const activeRegex = activeTerm ? focusRegex(activeTerm) : null;

  const toggleTerm = (term: KeyTerm) => {
    const next = activeTerm?.label === term.label ? null : term;
    setFocused(next);
    if (next) {
      // Wait for the re-render, then bring the first matching sentence into view.
      requestAnimationFrame(() => {
        answerRef.current?.querySelector('.is-focused')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
    }
  };

  const answerLabel = parsed.isRevised ? 'Revised answer' : 'Description';

  /** Sentences, dimmed or highlighted for the focused chip. */
  const renderSentences = (list: string[], keyPrefix: string) =>
    list.map((sentence, index) => {
      const matches = activeTerm ? sentenceMentions(sentence, activeTerm) : false;
      return (
        <Fragment key={`${keyPrefix}-${index}`}>
          {index > 0 && ' '}
          <span className={`caption-sentence ${activeTerm ? (matches ? 'is-focused' : 'is-dimmed') : ''}`}>
            {activeRegex && matches
              ? wrapMatches(sentence, activeRegex, 'term-focus')
              : emphasisPattern
                ? wrapMatches(sentence, emphasisPattern, 'object-emphasis')
                : renderMarks(sentence, markKindsShown)}
          </span>
        </Fragment>
      );
    });

  return (
    <div className="sidebar-text">
      {parsed.title && (
        <>
          <div className="sidebar-item-block">
            <span className="sidebar-item-label">Title</span>
            <div className="sidebar-item-title">{parsed.title}</div>
          </div>
          <div className="sidebar-item-separator" aria-hidden="true" />
        </>
      )}

      <div className="sidebar-item-block">
        <div className="answer-head">
          <span className={`sidebar-item-label ${parsed.isRevised ? 'is-revised' : ''}`}>{answerLabel}</span>
          {parsed.initial && (
            <button
              type="button"
              className="initial-toggle"
              aria-expanded={showInitial}
              onClick={() => setShowInitial((open) => !open)}
            >
              {showInitial ? 'Hide initial' : 'Show initial'}
              <span className={`initial-toggle-chevron ${showInitial ? 'open' : ''}`} aria-hidden="true">
                <Glyph name="chevron-down" />
              </span>
            </button>
          )}
        </div>

        {parsed.initial && showInitial && (
          <div className="initial-answer">
            <span className="sidebar-item-label">Initial answer</span>
            <p>{parsed.initial}</p>
          </div>
        )}

        <div ref={answerRef} className={`sidebar-item-description ${activeTerm ? 'has-focus' : ''}`}>
          {sentences.length === 0 ? (
            <span className="answer-pending">{streaming && parsed.isRevised ? 'Revising…' : streaming ? '…' : ''}</span>
          ) : (
            renderSentences(sentences, 'main')
          )}
          {streaming && sentences.length > 0 && <span className="stream-caret" aria-hidden="true" />}
          {details.map((detail, index) => (
            <div key={`${detail.label}-${index}`} className="topic-detail">
              <span className="topic-detail-label">{detail.label}</span>
              <p className="topic-detail-text">{renderSentences(detail.sentences, `detail-${index}`)}</p>
            </div>
          ))}
        </div>
        {legend.length > 0 && (
          <ul className="caption-legend" aria-label="Colour key">
            {legend.map((kind) => (
              <li key={kind} className={`legend-item legend-${kind}`}>
                <span className="legend-dot" aria-hidden="true" />
                {MARK_LABEL[kind]}
              </li>
            ))}
          </ul>
        )}
        {!parsed.unusable && <FunPoochandi text={parsed.answer} />}{/* FUN: Pooochandi (removable, see lib/funPoochandi.ts) */}
      </div>

      {terms.length > 0 && !action && (
        <div className="term-chips" role="group" aria-label="Focus on an object">
          {terms.map((term) => {
            const pressed = activeTerm?.label === term.label;
            return (
              <button
                key={term.label}
                type="button"
                className="term-chip"
                aria-pressed={pressed}
                onClick={() => toggleTerm(term)}
              >
                {term.label}
              </button>
            );
          })}
        </div>
      )}

      {terms.length > 0 && action && (
        <div className="term-chips" role="group" aria-label={CHIP_HINT[action]}>
          <span className="term-chips-hint">{CHIP_HINT[action]}</span>
          {terms.map((term) => {
            const open = openChoices === term.label;
            return (
              <button
                key={term.label}
                type="button"
                className={`term-chip is-action ${open ? 'is-open' : ''}`}
                title={chipTitle(action, term.label)}
                aria-expanded={open}
                onClick={() => setOpenChoices(open ? null : term.label)}
              >
                <Glyph name={CHIP_ICON[action]} />
                {term.label}
              </button>
            );
          })}
        </div>
      )}

      {/* The choices related to the tapped chip: for a person, each person, clothing, mood… */}
      {action && openChoices && terms.some((term) => term.label === openChoices) && (
        <div className="chip-choices" role="group" aria-label={`What to find out about the ${openChoices}`}>
          <div className="chip-choices-head">
            <span>
              {action === 'ask' ? 'Ask about ' : 'Add detail about '}
              <mark className="prompt-object">{openChoices}</mark>
            </span>
            <button type="button" className="chip-choices-close" onClick={() => setOpenChoices(null)} aria-label="Close the choices">
              <Glyph name="xmark" />
            </button>
          </div>
          <div className="chip-choices-list">
            {choicesFor(openChoices).map((choice) => {
              const ask = chipAsk(openChoices, choice);
              // With "Add detail", a choice already added under this caption is shown as done.
              const done = action === 'elaborate' && hasTopicDetail(text, ask.sectionLabel);
              return (
                <button
                  key={choice.id}
                  type="button"
                  className={`chip-choice ${done ? 'is-done' : ''}`}
                  disabled={done}
                  title={done ? 'Already added under this caption' : ask.prompt}
                  onClick={() => {
                    setOpenChoices(null);
                    onChip?.(ask, text);
                  }}
                >
                  <Glyph name={done ? 'check' : CHIP_ICON[action]} />
                  {choice.label}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});

/** The response streaming in now, or the latest one, pinned above the history. */
export function LiveCaptionCard({
  chipAction,
  onChip,
  pinnedKeys,
  onTogglePin
}: {
  chipAction?: ChipAction;
  onChip?: (ask: ChipAsk, caption: string) => void;
  /** pinKey() of every pinned response. */
  pinnedKeys?: ReadonlySet<string>;
  onTogglePin?: (prompt: string, text: string, time: number) => void;
}) {
  const live = useSyncExternalStore(liveCaption.subscribe, liveCaption.getSnapshot, liveCaption.getServerSnapshot);
  if (live.status === 'idle') return null;

  const isBusy = live.status === 'waiting' || live.status === 'streaming' || live.status === 'updating';
  const isWaiting = live.status === 'waiting';
  // While updating, the current answer stays fully readable; the new one replaces it when complete.
  const badge =
    live.status === 'streaming' ? 'Live' : isWaiting ? 'Analyzing' : live.status === 'updating' ? 'Updating' : 'Latest';

  return (
    <section
      className={`live-card ${isBusy ? 'is-busy' : ''} ${isWaiting && live.text ? 'is-stale' : ''}`}
      aria-live="polite"
      aria-busy={isBusy}
      aria-label="Current response"
    >
      <header className="live-card-head">
        <span className={`live-badge ${isBusy ? 'is-live' : ''}`}>
          <span className="live-dot" aria-hidden="true" />
          {badge}
        </span>
        <span className="live-prompt">
          <PromptHeading prompt={live.prompt} compact />
        </span>
        {/* Only a finished answer can be pinned: that is the one in the history. */}
        {onTogglePin && live.text && (live.status === 'done' || live.status === 'updating') && (
          <PinButton
            pinned={Boolean(pinnedKeys?.has(pinKey(live.prompt, live.text)))}
            onClick={() => onTogglePin(live.prompt, live.text, live.finishedAt ?? Date.now())}
          />
        )}
      </header>
      {live.text ? (
        <div
          className={`live-card-body ${live.replacedQuietly ? 'is-swapped' : ''}`}
          key={live.replacedQuietly ? live.finishedAt : 'body'}
        >
          <CaptionView
            text={live.text}
            streaming={live.status === 'streaming'}
            showChips
            chipAction={chipAction}
            onChip={onChip}
            emphasis={describePrompt(live.prompt).highlight}
          />
        </div>
      ) : (
        <div className="live-placeholder">Analyzing the first frame…</div>
      )}
      {live.rag.context.length > 0 && (
        <div className="live-context">
          Used {live.rag.context.length} earlier {live.rag.context.length === 1 ? 'caption' : 'captions'} as context
        </div>
      )}
    </section>
  );
}

/** Pins a response ("watch for this again"), or unpins it. */
export function PinButton({ pinned, onClick }: { pinned: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className={`pin-button ${pinned ? 'is-pinned' : ''}`}
      aria-pressed={pinned}
      title={pinned ? 'Unpin' : 'Pin: list later captions that look like this one, and use it first as context'}
      aria-label={pinned ? 'Unpin this response' : 'Pin this response'}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      <Glyph name="thumbtack" />
    </button>
  );
}

const formatClock = (time: number) => new Date(time).toLocaleTimeString();

const SidebarItem = memo(function SidebarItem({ item, emphasis }: { item: CaptionHistoryItem; emphasis: string | null }) {
  return <CaptionView text={item.text} emphasis={emphasis} />;
});

const NO_KEYS: ReadonlySet<string> = new Set();
const NO_TAGS: ReadonlyMap<string, string[]> = new Map();

/** The prompt of the caption on the card now; only changes when the prompt does, so groups rarely re-render. */
const currentPromptSnapshot = () => liveCaption.getSnapshot().prompt;

export const SidebarGroup = memo(function SidebarGroup({
  group,
  isOpen,
  onToggle,
  pinnedKeys = NO_KEYS,
  pinTags = NO_TAGS,
  onTogglePin
}: {
  group: CaptionHistoryGroup;
  isOpen: boolean;
  onToggle: (prompt: string) => void;
  /** pinKey() of every pinned response. */
  pinnedKeys?: ReadonlySet<string>;
  /** pinKey() of a caption -> the titles of the pins it looks like. */
  pinTags?: ReadonlyMap<string, string[]>;
  onTogglePin?: (prompt: string, text: string, time: number) => void;
}) {
  const currentPrompt = useSyncExternalStore(liveCaption.subscribe, currentPromptSnapshot, () => '');
  const isCurrent = currentPrompt === group.prompt;
  const emphasis = useMemo(() => describePrompt(group.prompt).highlight, [group.prompt]);
  return (
    <div className={`sidebar-accordion ${isCurrent ? 'is-current' : ''}`}>
      <button className="accordion-header" onClick={() => onToggle(group.prompt)} aria-current={isCurrent || undefined}>
        <span className="sidebar-prompt">
          <PromptHeading prompt={group.prompt} />
          {/* Under the title, so a narrow panel never squeezes the title itself. */}
          {isCurrent && <span className="current-tag">Current</span>}
        </span>
        <span className="sidebar-count">{group.items.length}</span>
        <span className={`accordion-chevron ${isOpen ? 'open' : ''}`}>
          <Glyph name="chevron-down" />
        </span>
      </button>
      <AnimatePresence initial={false}>
        {isOpen && (
          <m.div
            className="sidebar-accordion-body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: 'easeOut' }}
          >
            <div className="sidebar-items">
              {group.items.map((item) => (
                <m.div
                  className="sidebar-item"
                  key={item.time}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2 }}
                >
                  <div className="sidebar-item-head">
                    <span className="sidebar-time">{formatClock(item.time)}</span>
                    {(pinTags.get(pinKey(group.prompt, item.text)) ?? []).map((title) => (
                      <span key={title} className="pin-tag" title={`Looks like the pinned response: ${title}`}>
                        <Glyph name="thumbtack" />
                        Like: {title}
                      </span>
                    ))}
                    {onTogglePin && (
                      <PinButton
                        pinned={pinnedKeys.has(pinKey(group.prompt, item.text))}
                        onClick={() => onTogglePin(group.prompt, item.text, item.time)}
                      />
                    )}
                  </div>
                  <SidebarItem item={item} emphasis={emphasis} />
                </m.div>
              ))}
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
});

/**
 * A pinned response and every later caption that looks like it (lib/pins.ts), newest first,
 * collapsible like the prompt groups.
 */
export const PinGroup = memo(function PinGroup({
  pin,
  matches,
  isOpen,
  onToggle,
  onUnpin
}: {
  pin: Pin;
  /** This pin's matches, newest first. */
  matches: readonly PinMatch[];
  isOpen: boolean;
  onToggle: (id: string) => void;
  onUnpin: (id: string) => void;
}) {
  const title = useMemo(() => pinTitle(pin.text), [pin.text]);
  const emphasis = useMemo(() => describePrompt(pin.prompt).highlight, [pin.prompt]);
  const summary =
    matches.length === 0
      ? 'Pinned · no later match yet'
      : `Pinned · ${matches.length} later ${matches.length === 1 ? 'match' : 'matches'}`;
  return (
    <div className="sidebar-accordion pin-group">
      <button className="accordion-header" onClick={() => onToggle(pin.id)} aria-expanded={isOpen}>
        <span className="sidebar-prompt">
          <span className="prompt-heading" title={pin.text}>
            <Glyph name="thumbtack" className="prompt-kind-icon pin-icon" />
            <span className="prompt-heading-text">
              <span className="prompt-title">{title}</span>
              <span className="prompt-full">{summary}</span>
            </span>
          </span>
        </span>
        <span className="sidebar-count" title="Later captions that look like this one">
          {matches.length}
        </span>
        <span className={`accordion-chevron ${isOpen ? 'open' : ''}`}>
          <Glyph name="chevron-down" />
        </span>
      </button>
      <AnimatePresence initial={false}>
        {isOpen && (
          <m.div
            className="sidebar-accordion-body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: 'easeOut' }}
          >
            <div className="sidebar-items">
              <div className="sidebar-item pin-original">
                <div className="sidebar-item-head">
                  <span className="sidebar-time">{formatClock(pin.time)}</span>
                  <span className="pin-tag is-original">Pinned</span>
                  <PinButton pinned onClick={() => onUnpin(pin.id)} />
                </div>
                <div className="pin-prompt">
                  <PromptHeading prompt={pin.prompt} compact />
                </div>
                <CaptionView text={pin.text} emphasis={emphasis} />
              </div>
              {matches.length === 0 && (
                <div className="pin-empty">Later captions that look like this one will be listed here.</div>
              )}
              {matches.map((match) => (
                <div className="sidebar-item" key={`${match.time}-${match.prompt}`}>
                  <div className="sidebar-item-head">
                    <span className="sidebar-time">{formatClock(match.time)}</span>
                  </div>
                  <div className="pin-matched">
                    Matched on:
                    {match.matched.map((word) => (
                      <mark key={word} className="pin-word">
                        {word}
                      </mark>
                    ))}
                  </div>
                  {match.prompt !== pin.prompt && (
                    <div className="pin-prompt">
                      <PromptHeading prompt={match.prompt} compact />
                    </div>
                  )}
                  <CaptionView text={match.text} emphasis={describePrompt(match.prompt).highlight} />
                </div>
              ))}
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
});
