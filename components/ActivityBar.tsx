'use client';

import { useSyncExternalStore } from 'react';
import { liveCaption } from '@/lib/liveCaption';

/**
 * A thin animated bar along the top of the screen while the model is working on a description
 * (a new one, or an update made in the background while the current one stays readable).
 * Subscribes to the caption store itself, so the rest of the page does not re-render.
 */
export function ActivityBar() {
  const live = useSyncExternalStore(liveCaption.subscribe, liveCaption.getSnapshot, liveCaption.getServerSnapshot);
  const active = live.status === 'waiting' || live.status === 'streaming' || live.status === 'updating';
  return (
    <div
      className={`activity-bar ${active ? 'is-active' : ''}`}
      role="progressbar"
      aria-label={live.status === 'updating' ? 'Updating the description' : 'Making a description'}
      aria-hidden={!active}
    />
  );
}
