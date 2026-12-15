/**
 * Motion detection for lock mode's "Automatic" setting: a new picture is sent when the camera
 * picture has changed enough since the last picture the model saw, and not while the scene is
 * still. Works on a tiny grayscale copy of the frame, so checking a few times a second is cheap.
 */

export const MOTION_WIDTH = 64;
export const MOTION_HEIGHT = 48;

/**
 * Pixels must change by more than this (0–255) to count. Downscaling averages away most camera
 * noise; this removes the rest.
 */
const NOISE_FLOOR = 18;
/** Share of the picture that must change: 2% is about a hand moving at arm's length. */
const CHANGED_SHARE = 0.02;

/** Brightness of each RGBA pixel, written into `out`. */
export function toGrayscale(rgba: Uint8ClampedArray | Uint8Array, out: Uint8Array): Uint8Array {
  for (let i = 0, j = 0; j < out.length; i += 4, j++) {
    out[j] = (rgba[i] * 299 + rgba[i + 1] * 587 + rgba[i + 2] * 114) / 1000;
  }
  return out;
}

const mean = (frame: Uint8Array) => {
  let sum = 0;
  for (let i = 0; i < frame.length; i++) sum += frame[i];
  return sum / frame.length;
};

/**
 * Share of pixels (0–1) that differ by more than `noiseFloor` between two frames of the same size.
 * A change of the whole picture's brightness (auto-exposure, lights dimming) is taken out first.
 */
export function changedShare(a: Uint8Array, b: Uint8Array, noiseFloor = NOISE_FLOOR): number {
  const shift = mean(b) - mean(a);
  let changed = 0;
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(b[i] - a[i] - shift) > noiseFloor) changed++;
  }
  return changed / a.length;
}

/** Decides whether the camera picture changed since the last picture sent to the model. */
export class MotionDetector {
  private reference: Uint8Array | null = null;
  private readonly threshold: number;

  constructor(threshold = CHANGED_SHARE) {
    this.threshold = threshold;
  }

  /** True when `frame` differs enough from the last picture sent; always true before the first. */
  hasChanged(frame: Uint8Array): boolean {
    return this.changeSince(frame) >= this.threshold;
  }

  /** Share of the picture (0–1) that changed since the last picture sent; 1 before the first. */
  changeSince(frame: Uint8Array): number {
    if (!this.reference || this.reference.length !== frame.length) return 1;
    return changedShare(this.reference, frame);
  }

  /** Records the picture just sent; later frames are compared with it. */
  markSent(frame: Uint8Array): void {
    this.reference = Uint8Array.from(frame);
  }

  reset(): void {
    this.reference = null;
  }
}

export type MotionAction = 'send-now' | 'send-pending' | 'snapshot' | 'idle';

/** A kept snapshot is replaced only by a clearly bigger change, so it is not re-encoded on every check. */
const SNAPSHOT_STEP = 0.01;

/**
 * What the motion watcher does after one check. `share` is how much changed since the last picture
 * sent; `canSend` is false while an answer is being made or read; `pendingShare` is the change in
 * the snapshot already kept, or null.
 *
 * Nothing can be sent during that wait, but the camera is still watched: a change is kept as a
 * snapshot of that moment (the biggest change seen), and sent as soon as the wait is over, even
 * if the scene has gone back to how it was. Otherwise someone walking past, or an object picked up
 * and put back, during the wait would never be described.
 */
export function decideMotion(
  share: number,
  canSend: boolean,
  pendingShare: number | null,
  threshold = CHANGED_SHARE
): MotionAction {
  if (canSend) {
    if (pendingShare !== null) return 'send-pending';
    return share >= threshold ? 'send-now' : 'idle';
  }
  if (share < threshold) return 'idle';
  return pendingShare === null || share >= pendingShare + SNAPSHOT_STEP ? 'snapshot' : 'idle';
}
