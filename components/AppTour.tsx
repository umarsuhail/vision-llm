'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';

/**
 * A short guided introduction: highlights each part of the screen in turn and explains what it is.
 * Targets are found by their `data-tour` attribute; steps whose target is not on screen (for
 * example the history panel in "Camera only" view) are skipped automatically.
 */

type TourStep = { target?: string; title: string; body: string };

export const TOUR_STEPS: TourStep[] = [
  {
    title: 'Welcome to Vision AI',
    body: 'Vision AI looks through your camera and tells you what it sees. You can also ask it questions about the picture. This short tour shows what each part of the screen does.'
  },
  {
    target: 'camera',
    title: 'Camera view',
    body: 'Your live camera. Each time you ask something, one still picture is taken from here and sent to the vision model.'
  },
  {
    target: 'text-controls',
    title: 'Text size',
    body: 'Make all text bigger (A+) or smaller (A−). You can hide these buttons in Settings.'
  },
  {
    target: 'prompt',
    title: 'Prompt bar',
    body: 'Type a question about the picture, for example “What am I holding?”, and press Enter. Leave it empty to get a general description.'
  },
  {
    target: 'send',
    title: 'Send',
    body: 'Takes one picture now and asks your question about it.'
  },
  {
    target: 'lock',
    title: 'Lock (auto mode)',
    body: 'Keeps your prompt and makes an update when something moves or the scene changes. Each description stays for the reading time set in Settings (8 s to start with); a thin bar at the top shows while the next one is being made, and each update is kept in the history. To take pictures on a timer instead, set a wait under Lock mode in Settings. Press again to stop.'
  },
  {
    target: 'pause',
    title: 'Pause',
    body: 'Stops taking pictures and listening until you press it again.'
  },
  {
    target: 'settings',
    title: 'Settings',
    body: 'Choose the view, text size, the default prompt, voice input on or off, and whether earlier answers are used as context. The “How to” tab explains everything again, and you can restart this tour from there.'
  },
  {
    target: 'history',
    title: 'Answers and history',
    body: 'The top card shows the answer as it arrives (Live), then the most recent one (Latest). Chips under it name the objects it mentions: tap one to highlight it, or, if you choose so in Settings, to ask about it or rewrite the caption around it. Older answers are grouped by prompt below; open a group to read them.'
  },
  {
    title: 'You are ready',
    body: 'Press “Allow access” if you have not yet, then type a question and press Send. You can open this tour again from Settings → How to.'
  }
];

const CARD_WIDTH = 340;
const GAP = 14;
const SPOT_PADDING = 8;

type Rect = { top: number; left: number; width: number; height: number };

const findTarget = (name?: string): Rect | null => {
  if (!name) return null;
  const el = document.querySelector(`[data-tour="${name}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return null;
  return { top: r.top, left: r.left, width: r.width, height: r.height };
};

/** Places the explanation card next to the highlighted area, inside the window. */
const placeCard = (rect: Rect | null, cardHeight: number): CSSProperties => {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(CARD_WIDTH, vw - 32);
  const centered: CSSProperties = { width, left: (vw - width) / 2, top: Math.max(16, (vh - cardHeight) / 2) };
  // No target, or one covering most of the screen (the camera): keep the card in the middle.
  if (!rect || rect.width * rect.height > vw * vh * 0.5) return centered;

  const clampLeft = (left: number) => Math.min(Math.max(16, left), vw - width - 16);
  const clampTop = (top: number) => Math.min(Math.max(16, top), vh - cardHeight - 16);
  const midX = rect.left + rect.width / 2 - width / 2;
  const midY = rect.top + rect.height / 2 - cardHeight / 2;

  if (rect.top + rect.height + GAP + cardHeight <= vh - 16) {
    return { width, left: clampLeft(midX), top: rect.top + rect.height + GAP };
  }
  if (rect.top - GAP - cardHeight >= 16) {
    return { width, left: clampLeft(midX), top: rect.top - GAP - cardHeight };
  }
  if (rect.left - GAP - width >= 16) {
    return { width, left: rect.left - GAP - width, top: clampTop(midY) };
  }
  if (rect.left + rect.width + GAP + width <= vw - 16) {
    return { width, left: rect.left + rect.width + GAP, top: clampTop(midY) };
  }
  return centered;
};

/** Render only while the tour is open; it decides which steps apply when it mounts. */
export default function AppTour({ onClose }: { onClose: () => void }) {
  // Only steps whose target is on screen when the tour starts.
  const [steps] = useState<TourStep[]>(() => TOUR_STEPS.filter((step) => !step.target || findTarget(step.target)));
  const [index, setIndex] = useState(0);
  const [resizeTick, setResizeTick] = useState(0);
  const [cardHeight, setCardHeight] = useState(200);
  const cardRef = useRef<HTMLDivElement>(null);

  const step = steps[Math.min(index, steps.length - 1)];
  // Read from the page layout; recomputed when the step changes or the window is resized.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rect = useMemo(() => findTarget(step?.target), [step, resizeTick]);

  useEffect(() => {
    const onResize = () => setResizeTick((tick) => tick + 1);
    window.addEventListener('resize', onResize);
    const card = cardRef.current;
    const observer = card ? new ResizeObserver(() => setCardHeight(card.offsetHeight)) : null;
    if (card) observer?.observe(card);
    return () => {
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
    };
  }, []);

  const isLast = index >= steps.length - 1;
  const next = useCallback(() => (isLast ? onClose() : setIndex((i) => i + 1)), [isLast, onClose]);
  const back = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);

  useEffect(() => {
    cardRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      else if (event.key === 'ArrowRight') next();
      else if (event.key === 'ArrowLeft') back();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, next, back, onClose]);

  const cardStyle = useMemo(() => placeCard(rect, cardHeight), [rect, cardHeight]);

  if (!step) return null;

  return (
    <div className="tour" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      {rect ? (
        <div
          className="tour-spotlight"
          style={{
            top: rect.top - SPOT_PADDING,
            left: rect.left - SPOT_PADDING,
            width: rect.width + SPOT_PADDING * 2,
            height: rect.height + SPOT_PADDING * 2
          }}
        />
      ) : (
        <div className="tour-backdrop" />
      )}
      <div ref={cardRef} className="tour-card" style={cardStyle} tabIndex={-1}>
        <div className="tour-progress">
          {index + 1} / {steps.length}
        </div>
        <h3 id="tour-title" className="tour-title">
          {step.title}
        </h3>
        <p className="tour-body">{step.body}</p>
        <div className="tour-actions">
          <button type="button" className="tour-skip" onClick={onClose}>
            {isLast ? 'Close' : 'Skip tour'}
          </button>
          <div className="tour-nav">
            {index > 0 && (
              <button type="button" className="tour-btn secondary" onClick={back}>
                Back
              </button>
            )}
            <button type="button" className="tour-btn" onClick={next}>
              {isLast ? 'Get started' : index === 0 ? 'Show me' : 'Next'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
