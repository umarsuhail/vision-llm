'use client';

import { useSyncExternalStore } from 'react';
import { liveCaption } from '@/lib/liveCaption';
import type { RagInfo } from '@/lib/liveCaption';

const reasonText = (rag: RagInfo): string => {
  switch (rag.reason) {
    case 'used':
      return 'Earlier captions that match your question were added as background, so the answer can stay consistent.';
    case 'no-match':
      return 'No earlier caption matched your question, so only the current frame was used.';
    case 'not-question':
      return 'This prompt is a description, not a question. Descriptions always use the current frame only, so earlier captions are not added.';
    case 'disabled':
      return 'Context is turned off in Settings, so only the current frame was used.';
    case 'elaborate':
      return `You tapped “${rag.chipTerm ?? 'a chip'}”. The same picture was looked at again for that object, and the answer was added under the caption.`;
  }
};

const formatAge = (time: number) => {
  const minutes = Math.round((Date.now() - time) / 60_000);
  return minutes < 1 ? 'just now' : `${minutes} min ago`;
};

const formatClock = (time: number) => new Date(time).toLocaleTimeString();

/** Explains, step by step, how the current answer was produced (the RAG pipeline made visible). */
export function RagInsights() {
  const live = useSyncExternalStore(liveCaption.subscribe, liveCaption.getSnapshot, liveCaption.getServerSnapshot);

  if (live.status === 'idle') {
    return (
      <section className="rag-card" aria-label="How answers are made">
        <h4 className="rag-title">How answers are made</h4>
        <p className="rag-muted">Send a prompt or press Lock. This panel then shows how each answer was put together.</p>
      </section>
    );
  }

  const { rag } = live;
  const best = Math.max(...rag.context.map((doc) => doc.score), 0) || 1;

  return (
    <section className="rag-card" aria-label="How this answer was made">
      <h4 className="rag-title">How this answer was made</h4>
      {rag.reusedFrom !== undefined && (
        <p className="rag-reused">
          The camera picture hasn’t changed since {formatClock(rag.reusedFrom)}, so that answer is shown again without
          asking the model. The steps below are how it was made then.
        </p>
      )}
      <ol className="rag-steps">
        <li>
          <span className="rag-step-label">Your prompt</span>
          <p className="rag-prompt">{live.prompt}</p>
        </li>
        <li>
          <span className="rag-step-label">
            Earlier captions{rag.context.length > 0 ? ` (${rag.context.length})` : ''}
          </span>
          <p className="rag-muted">{reasonText(rag)}</p>
          {rag.context.length > 0 && (
            <ul className="rag-context">
              {rag.context.map((doc) => (
                <li key={`${doc.time}-${doc.text.slice(0, 20)}`}>
                  <div className="rag-context-meta">
                    <span>
                      {doc.pinned && <span className="rag-pinned">Pinned · </span>}
                      {formatAge(doc.time)}
                    </span>
                    <span className="rag-relevance" title="Relevance to your question">
                      <span style={{ width: `${Math.round((doc.score / best) * 100)}%` }} />
                    </span>
                  </div>
                  <p>{doc.text}</p>
                </li>
              ))}
            </ul>
          )}
        </li>
        <li>
          <span className="rag-step-label">Sent to the model</span>
          {rag.modelPrompt ? (
            <details className="rag-details">
              <summary>Show the exact prompt</summary>
              <pre>{rag.modelPrompt}</pre>
            </details>
          ) : (
            <p className="rag-muted">Nothing was sent to the model.</p>
          )}
        </li>
      </ol>
    </section>
  );
}
