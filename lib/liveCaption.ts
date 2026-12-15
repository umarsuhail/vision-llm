/**
 * The response currently streaming in (or the last one that finished), kept outside React state.
 * Only the components that show it subscribe, so streaming chunks re-render them and nothing else.
 */
import type { RetrievedDoc } from './rag';

/** How the prompt for the current response was put together (shown in the insights view). */
export type RagInfo = {
  /**
   * used: earlier captions were added; disabled: turned off in Settings; not-question: description
   * prompts never get context; no-match: nothing relevant was found; elaborate: a chip asked the
   * model for detail about one object in the same picture, added under the caption.
   */
  reason: 'used' | 'disabled' | 'not-question' | 'no-match' | 'elaborate';
  context: RetrievedDoc[];
  /** The exact prompt sent to the model (empty when no request was made). */
  modelPrompt: string;
  /**
   * Set when the camera picture had not changed and this answer was shown again without asking
   * the model: when the answer was first made. The other fields describe that first time.
   */
  reusedFrom?: number;
  /** The chip that detail was added about. */
  chipTerm?: string;
};

export type LiveCaptionState = {
  /**
   * idle: nothing yet; waiting: frame sent, no text yet; streaming: text arriving; done: finished;
   * updating: a new answer is being made in the background while the current one stays readable.
   */
  status: 'idle' | 'waiting' | 'streaming' | 'done' | 'updating';
  text: string;
  prompt: string;
  rag: RagInfo;
  /** When the current answer appeared (Date.now()), for the minimum reading time. */
  finishedAt?: number;
  /** The answer replaced an earlier one in one go after a quiet update (the card fades it in). */
  replacedQuietly?: boolean;
};

/** Streamed text is published at most this often. */
const FLUSH_MS = 120;

const NO_RAG: RagInfo = { reason: 'no-match', context: [], modelPrompt: '' };
const IDLE: LiveCaptionState = { status: 'idle', text: '', prompt: '', rag: NO_RAG };

export class LiveCaptionStore {
  private state: LiveCaptionState = IDLE;
  private listeners = new Set<() => void>();
  private pendingText: string | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  /** Last complete answer, restored if a later request fails mid-stream. */
  private lastDone: LiveCaptionState | null = null;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.state;

  getServerSnapshot = () => IDLE;

  private set(next: LiveCaptionState) {
    this.state = next;
    this.listeners.forEach((listener) => listener());
  }

  private cancelFlush() {
    if (this.flushTimer !== null) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    this.pendingText = null;
  }

  /**
   * A frame was sent. The previous answer stays visible until new text arrives. With `quiet`, it
   * stays fully readable until the new answer is complete and then is replaced in one go (no
   * streaming over the text being read); with nothing on screen yet, the answer streams as usual.
   */
  begin(prompt: string, rag: RagInfo, { quiet = false }: { quiet?: boolean } = {}) {
    this.cancelFlush();
    if (quiet && this.state.text) {
      this.set({ ...this.state, status: 'updating' });
      return;
    }
    this.set({ ...this.state, status: 'waiting', prompt, rag });
  }

  /** Streaming text so far (throttled). */
  update(text: string) {
    // A quiet update shows nothing until it is complete.
    if (this.state.status === 'updating') return;
    this.pendingText = text;
    if (this.flushTimer !== null) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      if (this.pendingText === null) return;
      const nextText = this.pendingText;
      this.pendingText = null;
      this.set({ ...this.state, status: 'streaming', text: nextText });
    }, FLUSH_MS);
  }

  finish(text: string, prompt?: string, rag?: RagInfo) {
    this.cancelFlush();
    if (!text) {
      this.fail();
      return;
    }
    this.lastDone = {
      status: 'done',
      text,
      prompt: prompt ?? this.state.prompt,
      rag: rag ?? this.state.rag,
      finishedAt: Date.now(),
      replacedQuietly: this.state.status === 'updating'
    };
    this.set(this.lastDone);
  }

  /** The request failed or was cancelled: show the last complete answer again, never a partial one. */
  fail() {
    this.cancelFlush();
    this.set(this.lastDone ?? IDLE);
  }
}

export const liveCaption = new LiveCaptionStore();
