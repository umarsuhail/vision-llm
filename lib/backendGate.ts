/**
 * Forwards requests to the vision backend one at a time and keeps the backend reserved until it
 * has really finished each one.
 *
 * The backend (a Flask server) keeps generating a caption even after the caller has hung up. If
 * we sent the next frame as soon as a browser gave up, frames would stack up on the backend,
 * every one would take longer than the last, and the backend would never catch up. So a slot is
 * released only when the backend's answer has been read to the end (or after `maxBusyMs`, for a
 * backend that never finishes), even when the browser has already left or timed out.
 */

export type GateLog = {
  info: (message: string) => void;
  warn: (message: string) => void;
};

export type GateTimers = {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
};

export type GateOptions = {
  /** Calls that may run on the backend at the same time. */
  concurrency?: number;
  /** A browser gets a timeout if the backend has not started answering within this time (queue wait included). */
  responseTimeoutMs: number;
  /** After this long, a call still holding the backend is cut and its slot freed. */
  maxBusyMs: number;
  /** A backend taking this long to start answering is logged as slow. */
  slowMs?: number;
  log?: GateLog;
  timers?: GateTimers;
};

/** Makes the backend call. `signal` fires only when the gate gives up on the backend (`maxBusyMs`). */
export type BackendCall = (signal: AbortSignal) => Promise<Response>;

export type ForwardResult =
  | { kind: 'response'; response: Response; body: ReadableStream<Uint8Array> | null }
  | { kind: 'timeout'; phase: 'queue' | 'upstream'; waitedMs: number }
  | { kind: 'client-gone' }
  | { kind: 'error'; error: unknown };

const defaultTimers: GateTimers = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>)
};

const seconds = (ms: number) => (ms / 1000).toFixed(1);

export class BackendGate {
  private busy = 0;
  private readonly queue: Array<() => void> = [];
  private readonly concurrency: number;
  private readonly responseTimeoutMs: number;
  private readonly maxBusyMs: number;
  private readonly slowMs: number;
  private readonly log: GateLog;
  private readonly timers: GateTimers;

  constructor(options: GateOptions) {
    this.concurrency = Math.max(1, options.concurrency ?? 1);
    this.responseTimeoutMs = options.responseTimeoutMs;
    this.maxBusyMs = options.maxBusyMs;
    this.slowMs = options.slowMs ?? Infinity;
    this.log = options.log ?? console;
    this.timers = options.timers ?? defaultTimers;
  }

  /**
   * Waits for a free slot, calls the backend, and resolves as soon as the backend starts answering
   * (with its streamed body), the time limit passes, the browser leaves, or the call fails.
   */
  forward(call: BackendCall, clientSignal?: AbortSignal): Promise<ForwardResult> {
    if (clientSignal?.aborted) return Promise.resolve({ kind: 'client-gone' });

    const { timers, log } = this;
    const arrivedAt = timers.now();

    return new Promise<ForwardResult>((resolve) => {
      let settled = false;
      let queued: (() => void) | null = null;
      let startedAt: number | null = null;
      let finished = false;
      /** Set once the browser no longer receives this answer; the backend is then only drained. */
      let abandoned = false;
      let detachBrowser = () => {};

      const settle = (result: ForwardResult) => {
        if (settled) return;
        settled = true;
        timers.clearTimeout(deadline);
        // Once the backend call has started, the listener stays until it ends (see `release`).
        if (startedAt === null) clientSignal?.removeEventListener('abort', onBrowserGone);
        resolve(result);
      };

      const leaveQueue = () => {
        if (!queued) return;
        const index = this.queue.indexOf(queued);
        if (index >= 0) this.queue.splice(index, 1);
        queued = null;
      };

      const abandon = (reason: string) => {
        if (abandoned || finished) return;
        abandoned = true;
        detachBrowser();
        log.info(`[generate] ${reason}; letting the backend finish before the next frame is sent.`);
      };

      const deadline = timers.setTimeout(() => {
        const waitedMs = timers.now() - arrivedAt;
        if (startedAt === null) {
          leaveQueue();
          log.warn(`[generate] Gave up after ${seconds(waitedMs)} s: the backend is still busy with an earlier request.`);
          settle({ kind: 'timeout', phase: 'queue', waitedMs });
          return;
        }
        log.warn(`[generate] The backend did not answer within ${seconds(waitedMs)} s.`);
        abandoned = true;
        settle({ kind: 'timeout', phase: 'upstream', waitedMs });
      }, this.responseTimeoutMs);

      const onBrowserGone = () => {
        if (startedAt === null) {
          leaveQueue();
          settle({ kind: 'client-gone' });
          return;
        }
        abandon(`Browser stopped waiting after ${seconds(timers.now() - arrivedAt)} s`);
        settle({ kind: 'client-gone' });
      };
      clientSignal?.addEventListener('abort', onBrowserGone, { once: true });

      const start = async () => {
        queued = null;
        this.busy++;
        const began = timers.now();
        startedAt = began;

        const backendSignal = new AbortController();
        const cap = timers.setTimeout(() => {
          log.warn(`[generate] The backend was still busy after ${seconds(this.maxBusyMs)} s; giving up on that request.`);
          backendSignal.abort(new Error(`Backend still busy after ${this.maxBusyMs} ms`));
        }, this.maxBusyMs);

        const release = () => {
          if (finished) return;
          finished = true;
          timers.clearTimeout(cap);
          clientSignal?.removeEventListener('abort', onBrowserGone);
          if (abandoned) {
            log.info(`[generate] The backend finished an abandoned request after ${seconds(timers.now() - began)} s.`);
          }
          this.busy--;
          this.next();
        };

        let response: Response;
        try {
          response = await call(backendSignal.signal);
        } catch (error) {
          release();
          settle({ kind: 'error', error });
          return;
        }

        const waitedMs = timers.now() - began;
        if (waitedMs >= this.slowMs) {
          log.warn(`[generate] The backend took ${seconds(waitedMs)} s to start answering.`);
        }

        if (!response.body) {
          release();
          settle({ kind: 'response', response, body: null });
          return;
        }

        const reader = response.body.getReader();
        let browser: ReadableStreamDefaultController<Uint8Array> | null = null;
        const body = abandoned
          ? null
          : new ReadableStream<Uint8Array>({
              start(controller) {
                browser = controller;
              },
              cancel() {
                abandon('Browser stopped reading the answer');
              }
            });
        detachBrowser = () => {
          browser = null;
        };
        if (body) settle({ kind: 'response', response, body });

        // Read the backend's answer to the end, passing it on while the browser still listens.
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            const target = browser as ReadableStreamDefaultController<Uint8Array> | null;
            if (target) {
              try {
                target.enqueue(value);
              } catch {
                detachBrowser();
              }
            }
          }
          (browser as ReadableStreamDefaultController<Uint8Array> | null)?.close();
        } catch (error) {
          try {
            (browser as ReadableStreamDefaultController<Uint8Array> | null)?.error(error);
          } catch {
            // the browser side is already closed
          }
        } finally {
          release();
        }
      };

      queued = () => void start();
      this.queue.push(queued);
      this.next();
    });
  }

  private next(): void {
    while (this.busy < this.concurrency && this.queue.length > 0) {
      const run = this.queue.shift()!;
      run();
    }
  }
}
