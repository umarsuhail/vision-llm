/**
 * Runs an async task strictly one at a time.
 *
 * Used for the capture loop: a frame is captured, sent, and its response fully received
 * before the next frame is captured. Timers are injectable so the scheduling can be unit
 * tested with a fake clock.
 */

export type RunResult = { nextDelayMs?: number } | void;

export type RunnerTimers = {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
};

const defaultTimers: RunnerTimers = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>)
};

export class SequentialRunner {
  private timer: unknown = null;
  private running = false;
  private pending = false;
  private pendingMinGapMs = 0;
  private autoIntervalMs: number | null = null;
  /** Count the auto interval from the end of a run (reading time) instead of from its start. */
  private autoGapAfterRun = false;
  private lastStart = -Infinity;
  private readonly task: () => Promise<RunResult>;
  private readonly timers: RunnerTimers;

  constructor(task: () => Promise<RunResult>, timers: RunnerTimers = defaultTimers) {
    this.task = task;
    this.timers = timers;
  }

  isRunning(): boolean {
    return this.running;
  }

  isAuto(): boolean {
    return this.autoIntervalMs !== null;
  }

  /**
   * Enables the periodic loop, or changes it. The first run happens after `initialDelayMs` (or
   * after the in-flight run). By default runs start `intervalMs` apart; with `gapAfterRun`, each
   * run starts `intervalMs` after the previous one finished, however long that one took.
   */
  startAuto(intervalMs: number, initialDelayMs = 0, { gapAfterRun = false }: { gapAfterRun?: boolean } = {}): void {
    this.autoIntervalMs = intervalMs;
    this.autoGapAfterRun = gapAfterRun;
    if (this.running) return;
    this.schedule(initialDelayMs);
  }

  /** Disables the periodic loop. Does not cancel an in-flight run or a pending retry. */
  stopAuto(): void {
    this.autoIntervalMs = null;
    if (!this.running && !this.pending) this.clearTimer();
  }

  /**
   * Asks for a run as soon as possible: immediately if idle and `minGapMs` has passed since
   * the last start, otherwise once the gap elapses, otherwise right after the in-flight run.
   * Repeated requests collapse into one run.
   */
  requestRun(minGapMs = 0): void {
    if (this.running) {
      this.pending = true;
      this.pendingMinGapMs = Math.max(this.pendingMinGapMs, minGapMs);
      return;
    }
    const elapsed = this.timers.now() - this.lastStart;
    this.schedule(Math.max(0, minGapMs - elapsed));
  }

  /** Cancels everything that has not started yet (loop, scheduled run, pending request). */
  stop(): void {
    this.autoIntervalMs = null;
    this.pending = false;
    this.pendingMinGapMs = 0;
    this.clearTimer();
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      this.timers.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private schedule(delayMs: number): void {
    this.clearTimer();
    if (delayMs <= 0) {
      void this.run();
      return;
    }
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      void this.run();
    }, delayMs);
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.lastStart = this.timers.now();
    let result: RunResult;
    try {
      result = await this.task();
    } catch {
      result = undefined;
    } finally {
      this.running = false;
    }
    this.afterRun(result);
  }

  private afterRun(result: RunResult): void {
    const elapsed = this.timers.now() - this.lastStart;
    if (this.pending) {
      this.pending = false;
      const gap = this.pendingMinGapMs;
      this.pendingMinGapMs = 0;
      this.schedule(Math.max(0, gap - elapsed));
      return;
    }
    if (result && typeof result.nextDelayMs === 'number') {
      this.schedule(result.nextDelayMs);
      return;
    }
    if (this.autoIntervalMs !== null) {
      this.schedule(this.autoGapAfterRun ? this.autoIntervalMs : Math.max(0, this.autoIntervalMs - elapsed));
    }
  }
}
