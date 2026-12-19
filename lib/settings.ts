/** User preferences, remembered in this browser between visits. */

export type ViewMode = 'standard' | 'camera' | 'insights';

/**
 * What tapping a chip under the current caption does. highlight: marks where the caption mentions
 * it; ask: asks the camera about it, giving a new caption; elaborate: adds a section about it under
 * the current caption, from the same picture (the caption itself is kept).
 */
export type ChipAction = 'highlight' | 'ask' | 'elaborate';

export type AppSettings = {
  /** standard: camera + prompt history; camera: camera only; insights: wide history + context panel. */
  viewMode: ViewMode;
  /** Shows the A- / A+ / size picker over the camera. */
  showTextControls: boolean;
  /** Adds relevant earlier captions to questions (retrieval-augmented prompts). */
  useSceneContext: boolean;
  chipAction: ChipAction;
  /** Colours risky, reminder and important words in captions (lib/textMarks.ts). Off: known objects only. */
  colourMarks: boolean;
  /**
   * Lock mode: 0 = automatic, a new picture whenever the scene changes or something moves (see
   * lib/motion.ts), and none while it stays still. Otherwise the seconds to wait after each answer
   * before the next picture, so there is time to read it. One of LOCK_INTERVAL_CHOICES.
   */
  lockIntervalSeconds: number;
  /** The prompt used whenever the prompt box is empty (manual sends and lock mode). */
  defaultPrompt: string;
  /**
   * Speech recognition for the prompt. Off: the microphone is never asked for or used, and no
   * audio goes to the browser's online speech service.
   */
  voiceInput: boolean;
  /**
   * Automatic lock mode: each description stays at least this many seconds before the next update
   * replaces it (0 = none; READING_AUTO = as long as an average reader needs, lib/readingTime.ts).
   * Changes in that time are captured and described when it ends. One of READING_TIME_CHOICES.
   */
  readingSeconds: number;
  /** Off: the camera is stopped, nothing is captured or sent, until it is switched on again. */
  cameraEnabled: boolean;
  /** Which camera to use; empty = the browser's default camera. */
  cameraDeviceId: string;
  /** Flip the preview left-right (selfie view). Only the screen: the model always gets the real image. */
  cameraMirror: boolean;
  /** Turn the picture, for a camera mounted sideways or upside down. Applies to the model's pictures too. */
  cameraRotation: CameraRotation;
  fontScale: number;
};

/** The lock-mode waits offered in Settings, in seconds (0 = automatic). */
export const LOCK_INTERVAL_CHOICES: readonly number[] = [0, 10, 20, 30, 60];
/** Reading time from the description's length at the average reading speed. */
export const READING_AUTO = -1;
/**
 * Reading times offered for automatic lock mode, in seconds (0 = off). 8 s, the old default, is no
 * longer offered, so a saved 8 becomes Auto, the new default.
 */
export const READING_TIME_CHOICES: readonly number[] = [READING_AUTO, 0, 3, 5, 10, 15];

export type CameraRotation = 0 | 90 | 180 | 270;
export const CAMERA_ROTATIONS: readonly CameraRotation[] = [0, 90, 180, 270];

/** The default prompt until the user sets their own in Settings ("Reset" brings it back). */
export const BUILT_IN_DEFAULT_PROMPT = 'Describe this image in detail, focusing on any visible hands or gestures.';
/** Longer saved prompts are treated as broken and replaced by the built-in one. */
export const MAX_DEFAULT_PROMPT_LENGTH = 1000;

export const DEFAULT_SETTINGS: AppSettings = {
  viewMode: 'standard',
  showTextControls: true,
  useSceneContext: true,
  chipAction: 'highlight',
  colourMarks: true,
  lockIntervalSeconds: 0,
  defaultPrompt: BUILT_IN_DEFAULT_PROMPT,
  voiceInput: false,
  readingSeconds: READING_AUTO,
  cameraEnabled: true,
  cameraDeviceId: '',
  cameraMirror: true,
  cameraRotation: 0,
  fontScale: 1
};

/** A usable default prompt from `value`, or the built-in one. */
export const cleanDefaultPrompt = (value: unknown): string => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text && text.length <= MAX_DEFAULT_PROMPT_LENGTH ? text : BUILT_IN_DEFAULT_PROMPT;
};

const STORAGE_KEY = 'vision-llm:settings';
const VIEW_MODES: readonly ViewMode[] = ['standard', 'camera', 'insights'];
const CHIP_ACTIONS: readonly ChipAction[] = ['highlight', 'ask', 'elaborate'];

/** Accepts stored JSON from any older or tampered version; anything invalid falls back to the default. */
export const parseSettings = (raw: string | null): AppSettings => {
  let value: Record<string, unknown> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) value = parsed as Record<string, unknown>;
  } catch {
    // Corrupt storage: use defaults.
  }
  const fontScale = Number(value.fontScale);
  return {
    viewMode: VIEW_MODES.includes(value.viewMode as ViewMode) ? (value.viewMode as ViewMode) : DEFAULT_SETTINGS.viewMode,
    showTextControls:
      typeof value.showTextControls === 'boolean' ? value.showTextControls : DEFAULT_SETTINGS.showTextControls,
    useSceneContext:
      typeof value.useSceneContext === 'boolean' ? value.useSceneContext : DEFAULT_SETTINGS.useSceneContext,
    // "rewrite" (rewrote the whole caption, which small models kept shortening) became "elaborate".
    chipAction:
      value.chipAction === 'rewrite'
        ? 'elaborate'
        : CHIP_ACTIONS.includes(value.chipAction as ChipAction)
          ? (value.chipAction as ChipAction)
          : DEFAULT_SETTINGS.chipAction,
    colourMarks: typeof value.colourMarks === 'boolean' ? value.colourMarks : DEFAULT_SETTINGS.colourMarks,
    defaultPrompt: cleanDefaultPrompt(value.defaultPrompt),
    voiceInput: typeof value.voiceInput === 'boolean' ? value.voiceInput : DEFAULT_SETTINGS.voiceInput,
    readingSeconds:
      typeof value.readingSeconds === 'number' && READING_TIME_CHOICES.includes(value.readingSeconds)
        ? value.readingSeconds
        : DEFAULT_SETTINGS.readingSeconds,
    cameraEnabled: typeof value.cameraEnabled === 'boolean' ? value.cameraEnabled : DEFAULT_SETTINGS.cameraEnabled,
    cameraDeviceId: typeof value.cameraDeviceId === 'string' ? value.cameraDeviceId : DEFAULT_SETTINGS.cameraDeviceId,
    cameraMirror: typeof value.cameraMirror === 'boolean' ? value.cameraMirror : DEFAULT_SETTINGS.cameraMirror,
    cameraRotation: CAMERA_ROTATIONS.includes(value.cameraRotation as CameraRotation)
      ? (value.cameraRotation as CameraRotation)
      : DEFAULT_SETTINGS.cameraRotation,
    lockIntervalSeconds:
      typeof value.lockIntervalSeconds === 'number' && LOCK_INTERVAL_CHOICES.includes(value.lockIntervalSeconds)
        ? value.lockIntervalSeconds
        : DEFAULT_SETTINGS.lockIntervalSeconds,
    fontScale: Number.isFinite(fontScale) && fontScale >= 0.8 && fontScale <= 1.4 ? fontScale : DEFAULT_SETTINGS.fontScale
  };
};

const TOUR_KEY = 'vision-llm:tour-seen';

/** Whether the first-visit tour was already shown in this browser (storage errors count as seen). */
export const hasSeenTour = (): boolean => {
  try {
    return window.localStorage.getItem(TOUR_KEY) === '1';
  } catch {
    return true;
  }
};

export const markTourSeen = (): void => {
  try {
    window.localStorage.setItem(TOUR_KEY, '1');
  } catch {
    // Not persisted: the tour may show again next visit.
  }
};

/** Storage can be unavailable (private windows, blocked site data); the app then just uses defaults. */
export const loadSettings = (): AppSettings => {
  try {
    return parseSettings(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return DEFAULT_SETTINGS;
  }
};

export const saveSettings = (settings: AppSettings): void => {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Not persisted; the current session still works.
  }
};

/** "10 s", "1 min": how a lock-mode wait is shown. */
/** The label of a reading-time choice. */
export const formatReadingTime = (seconds: number): string =>
  seconds === READING_AUTO ? 'Auto' : seconds === 0 ? 'Off' : formatWait(seconds);

export const formatWait = (seconds: number): string => (seconds % 60 === 0 ? `${seconds / 60} min` : `${seconds} s`);
