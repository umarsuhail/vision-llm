import { toGrayscale } from './motion.ts';

/** Browser-side helpers for turning the live camera feed into small, comparable still frames. */

/** Frames are uploaded as JPEGs downscaled to fit inside a square of this many pixels. */
const RESIZE_WIDTH = 512;
const JPEG_QUALITY = 0.5;

export const FINGERPRINT_SIZE = 8;
export const FINGERPRINT_DEDUPE_DISTANCE = 4;

export const isVideoReady = (video: HTMLVideoElement) =>
  video.readyState >= video.HAVE_CURRENT_DATA && video.videoWidth > 0 && video.videoHeight > 0;

/** Perceptual hash of the current frame, drawn straight from the video into a reused 8x8 canvas. */
export const computeFingerprint = (source: HTMLVideoElement, scratch: HTMLCanvasElement): string | null => {
  if (scratch.width !== FINGERPRINT_SIZE || scratch.height !== FINGERPRINT_SIZE) {
    scratch.width = FINGERPRINT_SIZE;
    scratch.height = FINGERPRINT_SIZE;
  }
  const ctx = scratch.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, FINGERPRINT_SIZE, FINGERPRINT_SIZE);
  const { data } = ctx.getImageData(0, 0, FINGERPRINT_SIZE, FINGERPRINT_SIZE);
  const gray = new Array<number>(FINGERPRINT_SIZE * FINGERPRINT_SIZE);
  let sum = 0;
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    const v = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
    gray[j] = v;
    sum += v;
  }
  const mean = sum / gray.length;
  let hex = '';
  let nibble = 0;
  for (let i = 0; i < gray.length; i++) {
    nibble = (nibble << 1) | (gray[i] >= mean ? 1 : 0);
    if ((i & 3) === 3) {
      hex += nibble.toString(16);
      nibble = 0;
    }
  }
  return hex;
};

/**
 * Downscaled JPEG of the current frame, drawn straight from the video into a reused canvas, and
 * turned by `rotation` (Settings → Camera) so the model gets the picture upright. Mirroring is
 * deliberately not applied: it is only for the preview, and would turn text backwards.
 */
export const captureUploadBlob = (
  source: HTMLVideoElement,
  scratch: HTMLCanvasElement,
  rotation: Rotation = 0
): Promise<Blob | null> => {
  const aspect = source.videoWidth / source.videoHeight;
  let width = RESIZE_WIDTH;
  let height = Math.round(RESIZE_WIDTH / aspect);
  if (height > RESIZE_WIDTH) {
    height = RESIZE_WIDTH;
    width = Math.round(RESIZE_WIDTH * aspect);
  }
  const out = rotatedSize(width, height, rotation);
  if (scratch.width !== out.width || scratch.height !== out.height) {
    scratch.width = out.width;
    scratch.height = out.height;
  }
  const ctx = scratch.getContext('2d');
  if (!ctx) return Promise.resolve(null);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (rotation) {
    ctx.translate(out.width / 2, out.height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(source, -width / 2, -height / 2, width, height);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  } else {
    ctx.drawImage(source, 0, 0, width, height);
  }
  return new Promise((resolve) => scratch.toBlob((blob) => resolve(blob), 'image/jpeg', JPEG_QUALITY));
};

export const hammingDistance = (a: string, b: string): number => {
  if (a.length !== b.length) return Number.MAX_SAFE_INTEGER;
  let distance = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) {
      distance += x & 1;
      x >>= 1;
    }
  }
  return distance;
};

/**
 * Tiny grayscale copy of the current frame for motion detection (lib/motion.ts), drawn into a
 * reused canvas and written into the reused `out` buffer, so checking several times a second
 * allocates almost nothing.
 */
export const sampleMotionFrame = (
  source: HTMLVideoElement,
  scratch: HTMLCanvasElement,
  out: Uint8Array,
  width: number,
  height: number
): Uint8Array | null => {
  if (scratch.width !== width || scratch.height !== height) {
    scratch.width = width;
    scratch.height = height;
  }
  const ctx = scratch.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, width, height);
  return toGrayscale(ctx.getImageData(0, 0, width, height).data, out);
};

export type Rotation = 0 | 90 | 180 | 270;

/** The size of a width x height picture after turning it by `rotation`. */
export const rotatedSize = (width: number, height: number, rotation: Rotation) =>
  rotation === 90 || rotation === 270 ? { width: height, height: width } : { width, height };

/**
 * How the camera preview is drawn: mirrored (selfie view) and turned. A quarter turn is `sideways`:
 * the video box then needs the panel's width and height swapped (and centring), or the turned
 * picture would not fill the screen.
 */
export const videoTransform = (rotation: Rotation, mirror: boolean): { sideways: boolean; transform: string } => {
  const sideways = rotation === 90 || rotation === 270;
  const parts = [sideways ? 'translate(-50%, -50%)' : '', mirror ? 'scaleX(-1)' : '', rotation ? `rotate(${rotation}deg)` : ''].filter(Boolean);
  return { sideways, transform: parts.length ? parts.join(' ') : 'none' };
};
