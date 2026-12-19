'use client';

import Image from 'next/image';
import dynamic from 'next/dynamic';
import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import type { CSSProperties } from 'react';
import { AnimatePresence, LazyMotion, domAnimation, m } from 'framer-motion';
import { AlertTriangleIcon, ChevronLeftIcon, ChevronRightIcon, CloseIcon } from '@/components/Icons';
import { Glyph } from '@/components/Glyph';
import { LruMap } from '@/lib/lruMap';
import { useVoiceRecognition } from '@/lib/useVoiceRecognition';
// Settings is a large dialog that most visits never open: its code loads on first use (or when
// the browser is idle, see below) instead of delaying the first picture.
const loadSettingsModal = () => import('@/components/SettingsModal');
const SettingsModal = dynamic(loadSettingsModal, { ssr: false });
import { ColourMarksContext, LiveCaptionCard, PinGroup, SidebarGroup } from '@/components/CaptionHistory';
import { addMatch, commonTerms, loadPins, matchPins, pinContextDocs, pinKey, pinTitle, removePin, replacePinText, savePins, togglePin } from '@/lib/pins';
import type { Pin, PinMatch } from '@/lib/pins';
import { parseResponse } from '@/lib/captionText';
import { liveCaption } from '@/lib/liveCaption';
import type { RagInfo } from '@/lib/liveCaption';
import { RagInsights } from '@/components/RagInsights';
import { ActivityBar } from '@/components/ActivityBar';
import { DEFAULT_SETTINGS, READING_AUTO, cleanDefaultPrompt, formatWait, loadSettings, saveSettings } from '@/lib/settings';
import { readingTimeMs } from '@/lib/readingTime';
import type { CameraRotation, ChipAction, ViewMode } from '@/lib/settings';
import { addTopicDetail, hasTopicDetail } from '@/lib/chipPrompts';
import type { ChipAsk } from '@/lib/chipTopics';
import { buildAugmentedPrompt, isQuestion, mergeContext, retrieveContext, retrievePinned } from '@/lib/rag';
import type { ContextDoc } from '@/lib/rag';
import { CAMERA_UNSUPPORTED_MESSAGE, describeCameraError, listCameras, openCamera, requestMicrophone } from '@/lib/camera';
import { FINGERPRINT_DEDUPE_DISTANCE, captureUploadBlob, computeFingerprint, hammingDistance, isVideoReady, sampleMotionFrame, videoTransform } from '@/lib/frameCapture';
import { MOTION_HEIGHT, MOTION_WIDTH, MotionDetector, decideMotion } from '@/lib/motion';
import { appendHistory, replaceHistoryText } from '@/lib/captionHistory';
import type { CaptionHistoryGroup } from '@/lib/captionHistory';
import { SequentialRunner } from '@/lib/sequentialRunner';
import type { RunResult } from '@/lib/sequentialRunner';
import { planRetry } from '@/lib/retryPolicy';
import type { CaptureFailure } from '@/lib/retryPolicy';

/** Minimum gap between two manual sends. */
const DEBOUNCE_MS = 3000;
/** Automatic lock mode: how often the camera is checked for movement. */
const MOTION_CHECK_MS = 300;
/** Automatic lock mode: pictures sent because of movement are at least this far apart. */
const MOTION_MIN_GAP_MS = 2000;
/**
 * How long to wait for the server to start answering. The server answers within its own limit
 * (VISION_UPSTREAM_TIMEOUT_MS, 60 s by default) with a 504 that says why, so this only has to
 * catch a server or proxy that never answers at all. It must stay above the server's limit.
 */
const RESPONSE_TIMEOUT_MS = 120000;
/** Once the caption is streaming, give up if no new text arrives for this long. */
const STREAM_IDLE_TIMEOUT_MS = 60000;
const API_URL = '/api/generate';
/** Shown when the model answers a capture with no text at all, so there is nothing to record. */
const EMPTY_ANSWER_TOAST =
  'The model gave an empty answer to this prompt, so nothing was added to the history. Try a shorter, more direct prompt.';
const CACHE_MAX_ENTRIES = 50;
/** Speech errors that retrying cannot fix: voice input is switched off and the user is told why. */
const FATAL_SPEECH_ERRORS: Record<string, string> = {
  'not-allowed': 'Microphone access denied. Please allow access and try again.',
  'service-not-allowed': 'Speech recognition is blocked in this browser or on this connection (it needs HTTPS).',
  network:
    'Speech recognition could not reach its online service. The browser sends audio to the internet, so this device needs internet access.',
  'audio-capture': 'No working microphone was found, or another app is using it.',
  'language-not-supported': 'This language is not supported for voice input.'
};
/** If the camera shows no picture this long after access is granted, offer a retry. */
const CAMERA_STALL_MS = 6000;

const NO_MATCHES: PinMatch[] = [];

/** Turns caption history into retrieval documents: only the final answer text of each caption. */
const toContextDocs = (groups: CaptionHistoryGroup[], excludePrompt: string): ContextDoc[] =>
  groups
    // Captions for the same prompt are left out: feeding a repeated question its own earlier
    // answers would make the model copy them instead of looking at the new frame.
    .filter((group) => group.prompt !== excludePrompt)
    .flatMap((group) =>
      group.items.map((item) => ({ text: parseResponse(item.text).answer, prompt: group.prompt, time: item.time }))
    );

/** A finished answer the model gave, and the picture it was made from. */
type Answer = {
  text: string;
  /** The prompt it is grouped under in the history. */
  prompt: string;
  /** How it was made, shown again when the answer is reused for an unchanged picture. */
  rag: RagInfo;
  blob: Blob;
  /** When the model made it. */
  time: number;
};

/** A tapped chip, done by the next capture run. */
/** A tapped chip and the related choice picked for it (see lib/chipTopics.ts). */
type ChipRequest = { kind: 'ask'; ask: ChipAsk } | { kind: 'elaborate'; ask: ChipAsk; base: Answer };

/** After detail is added to a caption, every cached copy of the old caption gives the new one. */
const replaceCachedAnswer = (
  cache: LruMap<string, Answer>,
  lastFingerprint: { current: { hash: string; answer: Answer } | null },
  old: Answer,
  next: Answer
) => {
  const sameAnswer = (answer: Answer) => answer.prompt === old.prompt && answer.text === old.text;
  const keys = [...cache.entries()].filter(([, answer]) => sameAnswer(answer)).map(([key]) => key);
  for (const key of keys) cache.set(key, next);
  const last = lastFingerprint.current;
  if (last && sameAnswer(last.answer)) lastFingerprint.current = { ...last, answer: next };
};

export default function Home() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const captionCacheRef = useRef<LruMap<string, Answer>>(new LruMap<string, Answer>(CACHE_MAX_ENTRIES));
  const lastFingerprintRef = useRef<{ hash: string; answer: Answer } | null>(null);
  /** The answer on the current caption card, for the "add detail" chip action. */
  const lastAnswerRef = useRef<Answer | null>(null);
  const pendingChipRef = useRef<ChipRequest | null>(null);
  const isPausedRef = useRef(false);
  const retryCountRef = useRef(0);
  // Scratch canvases are created once and reused for every frame instead of allocating new
  // canvases per capture (canvas memory is released lazily by the browser).
  const fingerprintCanvasRef = useRef<HTMLCanvasElement | null>(null);
  // Motion detection for automatic lock mode: a reused canvas and buffer, checked a few times a second.
  const motionCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const motionBufferRef = useRef(new Uint8Array(MOTION_WIDTH * MOTION_HEIGHT));
  const motionDetectorRef = useRef(new MotionDetector());
  /** Set by the motion watcher: the next capture was asked for because the scene changed. */
  const motionTriggeredRef = useRef(false);
  /**
   * A change seen while an answer was being made or read: a snapshot of that moment (the biggest
   * change seen), sent when the wait is over instead of the camera at that later time.
   */
  const pendingEventRef = useRef<{ frame: Uint8Array; share: number; blob: Promise<Blob | null> } | null>(null);
  const eventCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const uploadCanvasRef = useRef<HTMLCanvasElement | null>(null);
  // The runner always calls the latest capture closure, so timers never hold a stale one.
  const runnerRef = useRef<SequentialRunner | null>(null);
  const runCaptureRef = useRef<() => Promise<RunResult>>(async () => undefined);
  const isResizingRef = useRef(false);
  const appShellRef = useRef<HTMLDivElement>(null);
  // Detected after mount: evaluating `window` during render makes the server HTML differ
  // from the client's first render, which React reports as a hydration mismatch.
  const [hasSpeechRecognitionSupport, setHasSpeechRecognitionSupport] = useState(false);
  useEffect(() => {
    setHasSpeechRecognitionSupport('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);
  }, []);

  const [prompt, setPrompt] = useState('');
  // Mirrors `prompt` synchronously. A capture can start in the same tick the transcript arrives,
  // before React has re-rendered with the new state.
  const promptRef = useRef('');
  const [isLocked, setIsLocked] = useState(false);
  const [fixedPrompt, setFixedPrompt] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [isVoiceActive, setIsVoiceActive] = useState(false);
  const [isPausedForGeneration, setIsPausedForGeneration] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  /** Settings stays mounted after its first opening, so it keeps its tab like before. */
  const [settingsMounted, setSettingsMounted] = useState(false);
  const openSettings = useCallback(() => {
    setSettingsMounted(true);
    setIsSettingsOpen(true);
  }, []);
  // Fetch the Settings code once the page is idle, so the first opening has no wait.
  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 2000));
    const cancel = window.cancelIdleCallback ?? window.clearTimeout;
    const id = idle(() => void loadSettingsModal());
    return () => cancel(id);
  }, []);
  const [permissionsGranted, setPermissionsGranted] = useState(false);
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [isCameraLive, setIsCameraLive] = useState(false);
  const [cameraStalled, setCameraStalled] = useState(false);
  const [captionHistory, setCaptionHistory] = useState<CaptionHistoryGroup[]>([]);
  const [openPrompts, setOpenPrompts] = useState<Record<string, boolean>>({});
  /** Pinned responses (kept in this browser) and the later captions that look like them (this visit). */
  const [pins, setPins] = useState<Pin[]>([]);
  const [pinsLoaded, setPinsLoaded] = useState(false);
  const [pinMatches, setPinMatches] = useState<PinMatch[]>([]);
  const [openPins, setOpenPins] = useState<Record<string, boolean>>({});
  const pinsRef = useRef<Pin[]>([]);
  /** The last prompt sent; empty until then, so the default prompt from Settings is used. */
  const [lastUsedPrompt, setLastUsedPrompt] = useState('');
  const [sidebarWidth, setSidebarWidth] = useState(360);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [toasts, setToasts] = useState<Array<{ id: string; message: string }>>([]);
  const [fontScale, setFontScale] = useState(1);
  /** Retrieval-augmented prompts: add relevant earlier captions as context. */
  const [useSceneContext, setUseSceneContext] = useState(DEFAULT_SETTINGS.useSceneContext);
  const useSceneContextRef = useRef(DEFAULT_SETTINGS.useSceneContext);
  const [chipAction, setChipAction] = useState<ChipAction>(DEFAULT_SETTINGS.chipAction);
  /** Settings → Answers: colour risky, reminder and important words in captions. */
  const [colourMarks, setColourMarks] = useState(DEFAULT_SETTINGS.colourMarks);
  const [lockIntervalSeconds, setLockIntervalSeconds] = useState(DEFAULT_SETTINGS.lockIntervalSeconds);
  /** Used whenever the prompt box is empty; set in Settings. */
  const [defaultPrompt, setDefaultPrompt] = useState(DEFAULT_SETTINGS.defaultPrompt);
  /** Voice input on/off from Settings. The ref is read by speech callbacks, which can fire before a re-render. */
  const [voiceInput, setVoiceInput] = useState(DEFAULT_SETTINGS.voiceInput);
  const voiceInputRef = useRef(DEFAULT_SETTINGS.voiceInput);
  /** Automatic lock mode: minimum time each description stays on screen. The motion watcher reads the ref. */
  const [readingSeconds, setReadingSeconds] = useState(DEFAULT_SETTINGS.readingSeconds);
  const readingSecondsRef = useRef(DEFAULT_SETTINGS.readingSeconds);
  useEffect(() => {
    readingSecondsRef.current = readingSeconds;
  }, [readingSeconds]);
  /** Settings → Camera. The refs are read by camera callbacks that outlive a render. */
  const [cameraEnabled, setCameraEnabled] = useState(DEFAULT_SETTINGS.cameraEnabled);
  const cameraEnabledRef = useRef(DEFAULT_SETTINGS.cameraEnabled);
  const [cameraDeviceId, setCameraDeviceId] = useState(DEFAULT_SETTINGS.cameraDeviceId);
  const cameraDeviceIdRef = useRef(DEFAULT_SETTINGS.cameraDeviceId);
  const [cameraMirror, setCameraMirror] = useState(DEFAULT_SETTINGS.cameraMirror);
  const [cameraRotation, setCameraRotation] = useState<CameraRotation>(DEFAULT_SETTINGS.cameraRotation);
  const cameraRotationRef = useRef<CameraRotation>(DEFAULT_SETTINGS.cameraRotation);
  useEffect(() => {
    cameraRotationRef.current = cameraRotation;
  }, [cameraRotation]);
  const [cameras, setCameras] = useState<Array<{ deviceId: string; label: string }>>([]);
  const [viewMode, setViewMode] = useState<ViewMode>(DEFAULT_SETTINGS.viewMode);
  const [showTextControls, setShowTextControls] = useState(DEFAULT_SETTINGS.showTextControls);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [insightsWidth, setInsightsWidth] = useState(560);

  const historyRef = useRef<CaptionHistoryGroup[]>([]);
  useEffect(() => {
    historyRef.current = captionHistory;
    useSceneContextRef.current = useSceneContext;
  }, [captionHistory, useSceneContext]);

  // Saved preferences are read after mount (the server render cannot see browser storage).
  useEffect(() => {
    const saved = loadSettings();
    setViewMode(saved.viewMode);
    setShowTextControls(saved.showTextControls);
    setUseSceneContext(saved.useSceneContext);
    setChipAction(saved.chipAction);
    setColourMarks(saved.colourMarks);
    setLockIntervalSeconds(saved.lockIntervalSeconds);
    setDefaultPrompt(saved.defaultPrompt);
    setVoiceInput(saved.voiceInput);
    voiceInputRef.current = saved.voiceInput;
    setReadingSeconds(saved.readingSeconds);
    setCameraEnabled(saved.cameraEnabled);
    cameraEnabledRef.current = saved.cameraEnabled;
    setCameraDeviceId(saved.cameraDeviceId);
    cameraDeviceIdRef.current = saved.cameraDeviceId;
    setCameraMirror(saved.cameraMirror);
    setCameraRotation(saved.cameraRotation);
    setFontScale(saved.fontScale);
    setSettingsLoaded(true);
    const savedPins = loadPins();
    pinsRef.current = savedPins;
    setPins(savedPins);
    setPinsLoaded(true);
    // First visit: introduce the screen.
  }, []);

  useEffect(() => {
    // Not before loading, or the defaults would overwrite what was saved.
    if (!settingsLoaded) return;
    saveSettings({
      viewMode,
      showTextControls,
      useSceneContext,
      chipAction,
      colourMarks,
      lockIntervalSeconds,
      defaultPrompt,
      voiceInput,
      readingSeconds,
      cameraEnabled,
      cameraDeviceId,
      cameraMirror,
      cameraRotation,
      fontScale
    });
  }, [
    settingsLoaded,
    viewMode,
    showTextControls,
    useSceneContext,
    chipAction,
    colourMarks,
    lockIntervalSeconds,
    defaultPrompt,
    voiceInput,
    readingSeconds,
    cameraEnabled,
    cameraDeviceId,
    cameraMirror,
    cameraRotation,
    fontScale
  ]);
  const [isPaused, setIsPaused] = useState(false);

  const updatePrompt = useCallback((value: string) => {
    promptRef.current = value;
    setPrompt(value);
  }, []);

  const pushToast = useCallback((message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    // The same message is never stacked twice (e.g. a repeating device error).
    setToasts((prev) => (prev.some((toast) => toast.message === message) ? prev : [...prev, { id, message }]));
    setTimeout(() => {
      setToasts((prev) => prev.filter((toast) => toast.id !== id));
    }, 4000);
  }, []);

  const getRunner = useCallback(() => {
    if (!runnerRef.current) {
      runnerRef.current = new SequentialRunner(() => runCaptureRef.current());
    }
    return runnerRef.current;
  }, []);

  const { isListening, startListening, stopListening, changeLanguage, language } = useVoiceRecognition({
    onResult: (transcript, isFinal) => {
      if (isFinal && voiceInputRef.current) {
        updatePrompt(transcript);
        getRunner().requestRun(DEBOUNCE_MS);
      }
    },
    onError: (error) => {
      const fatalMessage = FATAL_SPEECH_ERRORS[error];
      if (fatalMessage) {
        setIsVoiceActive(false);
        pushToast(fatalMessage);
        return;
      }
      if (error === 'start-failed') {
        pushToast('Could not start speech recognition. Please try again.');
      } else if (error !== 'no-speech' && error !== 'aborted') {
        pushToast(`Speech recognition error: ${error}`);
      }
      if (error !== 'no-speech' && voiceInputRef.current && isVoiceActive && !isPausedForGeneration && !isPausedRef.current) {
        setTimeout(() => startListening(), 500);
      }
    },
    onEnd: () => {
      if (voiceInputRef.current && isVoiceActive && !isPausedForGeneration && !isPausedRef.current) {
        setTimeout(() => startListening(), 100);
      }
    }
  });

  useEffect(() => {
    pinsRef.current = pins;
    // Not before loading, or the empty list would overwrite the saved pins.
    if (pinsLoaded) savePins(pins);
  }, [pins, pinsLoaded]);

  const pushHistory = useCallback((text: string, usedPrompt: string) => {
    if (!text) return;
    const time = Date.now();
    setCaptionHistory((prev) => appendHistory(prev, text, usedPrompt, time));
    // A caption that looks like a pinned response is also listed under that pin.
    if (pinsRef.current.length === 0) return;
    const answers = historyRef.current.flatMap((group) => group.items.map((item) => parseResponse(item.text).answer));
    const found = matchPins(text, usedPrompt, pinsRef.current, commonTerms(answers));
    if (found.length === 0) return;
    setPinMatches((prev) =>
      found.reduce((list, match) => addMatch(list, { ...match, prompt: usedPrompt, text, time }), prev)
    );
  }, []);

  const handleTogglePin = useCallback((prompt: string, text: string, time: number) => {
    const wasPinned = pinsRef.current.find((pin) => pin.prompt === prompt && pin.text === text);
    if (wasPinned) setPinMatches((prev) => prev.filter((match) => match.pinId !== wasPinned.id));
    setPins((prev) => togglePin(prev, { prompt, text, time }, Date.now()));
  }, []);

  const handleUnpin = useCallback((id: string) => {
    setPinMatches((prev) => removePin([], prev, id).matches);
    setPins((prev) => removePin(prev, [], id).pins);
  }, []);

  const togglePinGroup = useCallback((id: string) => {
    setOpenPins((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const pinnedKeys = useMemo(() => new Set(pins.map((pin) => pinKey(pin.prompt, pin.text))), [pins]);
  /** For the "Like: …" tag on a caption in its prompt group. */
  const pinTags = useMemo(() => {
    const titles = new Map(pins.map((pin) => [pin.id, pinTitle(pin.text)]));
    const tags = new Map<string, string[]>();
    for (const match of pinMatches) {
      const title = titles.get(match.pinId);
      if (!title) continue;
      const key = pinKey(match.prompt, match.text);
      const list = tags.get(key) ?? [];
      if (!list.includes(title)) tags.set(key, [...list, title]);
    }
    return tags;
  }, [pins, pinMatches]);
  const matchesByPin = useMemo(() => {
    const byPin = new Map<string, PinMatch[]>();
    for (const match of pinMatches) byPin.set(match.pinId, [...(byPin.get(match.pinId) ?? []), match]);
    return byPin;
  }, [pinMatches]);

  const getCanvas = (ref: { current: HTMLCanvasElement | null }) => {
    if (!ref.current) ref.current = document.createElement('canvas');
    return ref.current;
  };

  const safeStringify = (value: unknown) => {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  };

  /**
   * One capture: grab the current frame, send it, and stream the caption back.
   * Runs strictly one at a time via the SequentialRunner; the returned value tells the runner
   * when to try again after a failure. A tapped chip (see handleChip) is done by the next run.
   */
  const runCapture = useCallback(async (): Promise<RunResult> => {
    if (isPausedRef.current) return;
    const video = videoRef.current;
    if (!video || !isVideoReady(video)) return;

    const chip = pendingChipRef.current;
    pendingChipRef.current = null;

    let promptToUse: string;
    let promptForModel: string;
    let rag: RagInfo;
    let blob: Blob | null;
    let fingerprint: string | null = null;
    let cacheKey: string | null = null;
    // Automatic lock mode: each change gets its own update. It is made quietly: the current
    // description stays readable (a loader shows at the top) until the update replaces it whole.
    const automatic = isLocked && lockIntervalSeconds === 0;
    let quiet = false;

    if (chip?.kind === 'elaborate') {
      // The same picture as the caption, asked about one object. The answer is added under the
      // caption, which stays readable meanwhile and is never rewritten (small models shortened it).
      promptToUse = chip.base.prompt;
      promptForModel = chip.ask.prompt;
      rag = { reason: 'elaborate', context: [], modelPrompt: promptForModel, chipTerm: chip.ask.sectionLabel };
      blob = chip.base.blob;
      quiet = true;
    } else {
      // A chip question is a one-off: it does not become the prompt for later sends.
      promptToUse = chip
        ? chip.ask.prompt
        : promptRef.current.trim() || (isLocked ? fixedPrompt : lastUsedPrompt) || defaultPrompt;
      if (!chip) setLastUsedPrompt(promptToUse);

      // A change seen while the previous answer was being made or read: send the snapshot of that
      // moment, not the camera now, which may no longer show it (someone already walked past).
      const event = chip ? null : pendingEventRef.current;
      if (event) pendingEventRef.current = null;
      // A picture asked for because something moved goes to the model: the "unchanged" check
      // below is too coarse (8x8 pixels) to see a hand move, and would show the old answer again.
      const movedSinceLastPicture = motionTriggeredRef.current || event !== null;
      motionTriggeredRef.current = false;
      // Later movement is measured against this picture, the one the model is about to see.
      const motionFrame = event
        ? event.frame
        : sampleMotionFrame(video, getCanvas(motionCanvasRef), motionBufferRef.current, MOTION_WIDTH, MOTION_HEIGHT);
      if (motionFrame) motionDetectorRef.current.markSent(motionFrame);

      if (automatic && !chip) {
        const shown = liveCaption.getSnapshot();
        quiet = Boolean(shown.text) && shown.prompt === promptToUse;
      }

      // The cache is keyed by what the camera shows now, which an earlier snapshot may not match.
      fingerprint = event ? null : computeFingerprint(video, getCanvas(fingerprintCanvasRef));
      cacheKey = fingerprint ? `${promptToUse}::${fingerprint}` : null;
      if (fingerprint && cacheKey && !movedSinceLastPicture) {
        const cached = captionCacheRef.current.get(cacheKey);
        const last = lastFingerprintRef.current;
        const similar =
          last && last.answer.prompt === promptToUse && hammingDistance(last.hash, fingerprint) <= FINGERPRINT_DEDUPE_DISTANCE
            ? last.answer
            : undefined;
        const reused = cached ?? similar;
        if (reused) {
          // The picture has not changed: show the answer again, with how it was first made.
          pushHistory(reused.text, promptToUse);
          liveCaption.finish(reused.text, promptToUse, { ...reused.rag, reusedFrom: reused.time });
          lastAnswerRef.current = reused;
          if (cached) lastFingerprintRef.current = { hash: fingerprint, answer: cached };
          else captionCacheRef.current.set(cacheKey, reused);
          return;
        }
      }

      blob = event ? await event.blob : await captureUploadBlob(video, getCanvas(uploadCanvasRef), cameraRotationRef.current);
      if (!blob) return;

      const contextEnabled = useSceneContextRef.current;
      const asksQuestion = isQuestion(promptToUse);
      // Pinned responses come first, with no age limit; then the recent captions.
      const context =
        contextEnabled && asksQuestion
          ? mergeContext(
              retrievePinned(pinContextDocs(pinsRef.current, promptToUse), promptToUse),
              retrieveContext(toContextDocs(historyRef.current, promptToUse), promptToUse)
            )
          : [];
      promptForModel = buildAugmentedPrompt(promptToUse, context);
      rag = {
        reason: !contextEnabled ? 'disabled' : !asksQuestion ? 'not-question' : context.length ? 'used' : 'no-match',
        context,
        modelPrompt: promptForModel
      };
    }
    const frameBlob = blob;

    setIsGenerating(true);
    liveCaption.begin(promptToUse, rag, { quiet });

    const wasVoiceActive = isVoiceActive;
    if (wasVoiceActive) {
      setIsPausedForGeneration(true);
      stopListening();
    }

    try {
      const formData = new FormData();
      formData.append('image', frameBlob, 'image.jpg');
      formData.append('prompt', promptForModel);

      const controller = new AbortController();
      abortControllerRef.current = controller;
      let timeoutId = setTimeout(() => controller.abort(), RESPONSE_TIMEOUT_MS);
      // Restarts the give-up timer; called whenever the server shows signs of life.
      const extendTimeout = () => {
        clearTimeout(timeoutId);
        timeoutId = setTimeout(() => controller.abort(), STREAM_IDLE_TIMEOUT_MS);
      };

      let captionText = '';
      try {
        const response = await fetch(API_URL, {
          method: 'POST',
          body: formData,
          signal: controller.signal
        });
        extendTimeout();

        if (!response.ok) {
          let errorDetail: unknown = null;
          let errorText = `HTTP ${response.status}`;
          try {
            const errorJson = await response.clone().json();
            errorDetail = errorJson;
            if (errorJson && typeof errorJson === 'object' && 'error' in errorJson) {
              const message = (errorJson as { error?: string }).error;
              if (message) errorText = message;
            }
          } catch {
            try {
              const text = await response.text();
              if (text) errorText = text;
            } catch {
              // ignore
            }
          }

          const httpError = new Error(errorText) as Error & { detail?: unknown; status?: number };
          httpError.detail = errorDetail;
          httpError.status = response.status;
          throw httpError;
        }

        const reader = response.body?.getReader();
        if (!reader) throw new Error('No response body');

        const decoder = new TextDecoder('utf-8');
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          extendTimeout();
          captionText += decoder.decode(value, { stream: true });
          liveCaption.update(captionText);
        }
        captionText += decoder.decode();
      } finally {
        clearTimeout(timeoutId);
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
      }

      retryCountRef.current = 0;
      // A refusal or a loop is shown, but never reused, rewritten or given chips.
      const usable = Boolean(captionText.trim()) && !parseResponse(captionText).unusable;

      if (chip?.kind === 'elaborate') {
        const extended = usable
          ? addTopicDetail(chip.base.text, chip.ask.term, parseResponse(captionText).answer, {
              label: chip.ask.sectionLabel,
              keepAll: chip.ask.keepAll
            })
          : null;
        if (!extended) {
          // Keep the caption as it was rather than add something empty or wrong.
          liveCaption.fail();
          pushToast(`The model found nothing to add for “${chip.ask.sectionLabel}”. Try another choice.`);
          return;
        }
        // The caption keeps how it was made; the added section is described in the panel.
        const detailed: Answer = { ...chip.base, text: extended, rag, time: Date.now() };
        liveCaption.finish(extended, promptToUse, rag);
        setCaptionHistory((prev) => replaceHistoryText(prev, promptToUse, chip.base.text, extended, detailed.time));
        setPins((prev) => replacePinText(prev, promptToUse, chip.base.text, extended));
        replaceCachedAnswer(captionCacheRef.current, lastFingerprintRef, chip.base, detailed);
        lastAnswerRef.current = detailed;
        return;
      }

      if (!chip && !captionText.trim()) {
        // The model stopped at once and said nothing (moondream does this to many long
        // instructions). Say so: otherwise the card just resets and nothing reaches the history,
        // which looks as if the app dropped the caption.
        liveCaption.fail();
        pushToast(EMPTY_ANSWER_TOAST);
        return;
      }
      if (quiet && !usable) {
        // A refusal or a loop must not replace a good description.
        liveCaption.fail();
        return;
      }
      if (chip && !usable) {
        // Small models often answer nothing to a choice; say so, and keep the caption on screen.
        liveCaption.fail();
        pushToast(`The model had nothing to say for “${chip.ask.choiceLabel}” about the ${chip.ask.term}. Try another choice.`);
        return;
      }
      liveCaption.finish(captionText, promptToUse, rag);
      pushHistory(captionText, promptToUse);
      if (usable) {
        const answer: Answer = { text: captionText, prompt: promptToUse, rag, blob: frameBlob, time: Date.now() };
        lastAnswerRef.current = answer;
        if (fingerprint && cacheKey) {
          captionCacheRef.current.set(cacheKey, answer);
          lastFingerprintRef.current = { hash: fingerprint, answer };
        }
      }
    } catch (error) {
      const err = error as Error & { name?: string; detail?: unknown; status?: number };
      liveCaption.fail();
      if (isPausedRef.current) {
        // The request was aborted by Pause (or unmount); nothing to retry.
        return;
      }
      // The retry repeats the tapped chip, not an ordinary capture.
      if (chip && !pendingChipRef.current) pendingChipRef.current = chip;
      const isTimeout = err.name === 'AbortError';
      const detailText = err.detail ? ` Detail: ${safeStringify(err.detail)}` : '';
      console.error(isTimeout ? '[generate] Request timeout' : '[generate] Client error', {
        typeofError: typeof error,
        error
      });

      const message = err.message || 'Unknown error';
      const failure: CaptureFailure = isTimeout
        ? { kind: 'timeout' }
        : typeof err.status === 'number'
          ? { kind: 'http', status: err.status, message, detail: detailText }
          : { kind: 'network', message };
      const plan = planRetry(failure, retryCountRef.current);
      retryCountRef.current = plan.nextAttempt;
      if (plan.toast) pushToast(plan.toast);
      return { nextDelayMs: plan.delayMs };
    } finally {
      setIsGenerating(false);
      if (wasVoiceActive) {
        if (!isPausedRef.current) {
          updatePrompt('');
        }
        setIsPausedForGeneration(false);
        if (!isPausedRef.current && voiceInputRef.current) {
          startListening();
        }
      }
    }
  }, [isLocked, lockIntervalSeconds, fixedPrompt, lastUsedPrompt, defaultPrompt, isVoiceActive, startListening, stopListening, pushToast, pushHistory, updatePrompt]);

  useEffect(() => {
    runCaptureRef.current = runCapture;
  }, [runCapture]);

  /**
   * A chip under the current caption was tapped with the "ask" or "add detail" chip action. It runs
   * through the same one-at-a-time runner as every capture, right after the one in progress.
   */
  const handleChip = useCallback(
    (ask: ChipAsk, caption: string) => {
      if (isPausedRef.current) {
        pushToast('Resume the camera to use the chips.');
        return;
      }
      if (chipAction === 'elaborate') {
        const base = lastAnswerRef.current;
        if (!base || base.text !== caption) {
          pushToast('Detail can only be added to the newest caption. Use the chips on that one.');
          return;
        }
        if (hasTopicDetail(base.text, ask.sectionLabel)) {
          pushToast(`“${ask.sectionLabel}” is already under this caption.`);
          return;
        }
        pendingChipRef.current = { kind: 'elaborate', ask, base };
      } else {
        pendingChipRef.current = { kind: 'ask', ask };
      }
      getRunner().requestRun(0);
    },
    [chipAction, getRunner, pushToast]
  );

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  };

  /** The camera list for Settings (names are known once camera access was given). */
  const refreshCameras = useCallback(async () => {
    try {
      setCameras(await listCameras());
    } catch {
      // Not available in this browser; the list stays as it was.
    }
  }, []);

  /**
   * Opens (or reopens) the camera chosen in Settings and shows it. Returns false when it could not
   * start; the reason is shown as a message.
   */
  const startCamera = async (deviceId: string): Promise<boolean> => {
    setIsCameraLive(false);
    setCameraStalled(false);
    stopStream();

    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setPermissionError(CAMERA_UNSUPPORTED_MESSAGE);
      return false;
    }

    let stream: MediaStream;
    try {
      const opened = await openCamera(deviceId);
      stream = opened.stream;
      if (opened.fellBack) pushToast('The chosen camera was not found, so the default camera is used.');
    } catch (error) {
      const message = describeCameraError(error);
      console.error('[camera] could not start', error);
      pushToast(message);
      setPermissionError(message);
      return false;
    }

    streamRef.current = stream;
    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      setIsCameraLive(false);
      setCameraStalled(true);
    });

    const video = videoRef.current;
    if (video) {
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      video.play().catch((err) => {
        // A newer stream replaced this one before it played (camera switched, retried): not a failure.
        if ((err as Error)?.name === 'AbortError') return;
        console.error('[camera] video.play() failed', err);
        pushToast('The camera could not start playing. Try again.');
      });
    }
    void refreshCameras();
    return true;
  };

  const requestAccess = async () => {
    setPermissionError(null);
    // With the camera switched off in Settings, access is given but the camera stays off.
    if (cameraEnabledRef.current && !(await startCamera(cameraDeviceIdRef.current))) {
      setPermissionsGranted(false);
      setIsVoiceActive(false);
      stopListening();
      return;
    }
    setPermissionsGranted(true);

    // The microphone is requested separately: a missing or blocked microphone must not stop the camera.
    // With voice input off in Settings it is not asked for at all.
    if (voiceInputRef.current && hasSpeechRecognitionSupport && !isPaused) {
      if (await requestMicrophone()) {
        setIsVoiceActive(true);
        startListening();
      } else {
        setIsVoiceActive(false);
        pushToast('Microphone unavailable. Voice input is off, the camera still works.');
      }
    } else {
      setIsVoiceActive(false);
      stopListening();
    }
  };

  // Camera granted but no picture arriving: stop showing a silent black screen.
  useEffect(() => {
    if (!permissionsGranted || isCameraLive || !cameraEnabled) return;
    const id = setTimeout(() => setCameraStalled(true), CAMERA_STALL_MS);
    return () => clearTimeout(id);
  }, [permissionsGranted, isCameraLive, cameraEnabled]);

  // Keep the camera list current when a camera is plugged in or out.
  useEffect(() => {
    if (!permissionsGranted || !navigator.mediaDevices?.addEventListener) return;
    const onChange = () => void refreshCameras();
    navigator.mediaDevices.addEventListener('devicechange', onChange);
    return () => navigator.mediaDevices.removeEventListener('devicechange', onChange);
  }, [permissionsGranted, refreshCameras]);

  /**
   * Settings → Camera on/off. Off stops the camera and every capture (the lock stays as it is, so
   * it carries on when the camera is back); on starts the camera again.
   */
  const changeCameraEnabled = async (on: boolean) => {
    cameraEnabledRef.current = on;
    setCameraEnabled(on);
    if (!on) {
      getRunner().stop();
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      stopStream();
      if (videoRef.current) videoRef.current.srcObject = null;
      setIsCameraLive(false);
      setCameraStalled(false);
      return;
    }
    if (!permissionsGranted) return;
    if ((await startCamera(cameraDeviceIdRef.current)) && isLocked && !isPaused) {
      startLockLoop(lockIntervalSeconds, 1000);
    }
  };

  /** Settings → View. A view that shows the panel reopens it if it was collapsed. */
  const changeViewMode = (mode: ViewMode) => {
    setViewMode(mode);
    if (mode !== 'camera') setIsSidebarCollapsed(false);
  };

  /** How the preview is mirrored and turned (Settings → Camera). */
  const previewTransform = videoTransform(cameraRotation, cameraMirror);

  /** Settings → Camera to use: switches to it straight away while the camera is on. */
  const changeCameraDevice = (deviceId: string) => {
    cameraDeviceIdRef.current = deviceId;
    setCameraDeviceId(deviceId);
    if (permissionsGranted && cameraEnabledRef.current) void startCamera(deviceId);
  };

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setSidebarWidth(Math.max(260, Math.round(window.innerWidth * 0.2)));
      setInsightsWidth(Math.max(420, Math.round(window.innerWidth * 0.42)));
    }
    return () => {
      runnerRef.current?.stop();
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop());
        streamRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    let rafId: number | null = null;
    let pendingClientX = 0;

    const handleMouseMove = (event: MouseEvent) => {
      if (!isResizingRef.current || isSidebarCollapsed) return;
      pendingClientX = event.clientX;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        const minWidth = Math.round(window.innerWidth * 0.2);
        const maxWidth = Math.round(window.innerWidth * 0.35);
        const nextWidth = Math.min(maxWidth, Math.max(minWidth, window.innerWidth - pendingClientX - 16));
        setSidebarWidth(nextWidth);
      });
    };

    const handleMouseUp = () => {
      if (isResizingRef.current) {
        isResizingRef.current = false;
        appShellRef.current?.classList.remove('is-resizing');
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [isSidebarCollapsed]);

  /**
   * Starts or retimes the lock-mode loop. A set wait counts from the end of each answer, so the
   * answer can be read before the next picture. Automatic (0) has no timer: the motion watcher
   * below sends a picture whenever the scene changes.
   */
  const startLockLoop = (seconds: number, initialDelayMs: number) => {
    if (seconds > 0) getRunner().startAuto(seconds * 1000, initialDelayMs, { gapAfterRun: true });
    else getRunner().stopAuto();
  };

  /** Voice input on/off from Settings, applied at once: off stops listening; on asks for the microphone. */
  const changeVoiceInput = async (on: boolean) => {
    voiceInputRef.current = on;
    setVoiceInput(on);
    if (!on) {
      setIsVoiceActive(false);
      setIsPausedForGeneration(false);
      stopListening();
      return;
    }
    if (!permissionsGranted || !hasSpeechRecognitionSupport) return;
    if (await requestMicrophone()) {
      setIsVoiceActive(true);
      if (!isPausedRef.current) startListening();
    } else {
      pushToast('Microphone unavailable. Voice input is off, the camera still works.');
    }
  };

  /** A new default prompt applies at once wherever the old one was in use, including a running lock. */
  const changeDefaultPrompt = (value: string) => {
    const next = cleanDefaultPrompt(value);
    if (lastUsedPrompt === defaultPrompt) setLastUsedPrompt('');
    if (isLocked && fixedPrompt === defaultPrompt) setFixedPrompt(next);
    setDefaultPrompt(next);
  };

  const changeLockInterval = (seconds: number) => {
    setLockIntervalSeconds(seconds);
    // A change while lock mode runs applies now: the next picture waits the new time from here.
    if (isLocked && !isPaused) startLockLoop(seconds, seconds * 1000);
  };

  // Automatic lock mode: look at the camera a few times a second and send a picture when the
  // scene has changed since the last picture sent. Nothing is sent while the scene is still.
  // The first check always counts as a change, so turning lock on (or resuming) sends a picture.
  const watchForMotion = isLocked && lockIntervalSeconds === 0 && !isPaused && isCameraLive;
  useEffect(() => {
    if (!watchForMotion) return;
    const detector = motionDetectorRef.current;
    detector.reset();
    pendingEventRef.current = null;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const video = videoRef.current;
      const shown = liveCaption.getSnapshot();
      // A change gets an update once the model is free and the current description has had its
      // reading time (Settings). Meanwhile the camera is still watched: a change is kept as a
      // snapshot of that moment and sent next, so short events (someone walking past) are not lost.
      const busy = shown.status === 'waiting' || shown.status === 'streaming' || shown.status === 'updating';
      // Auto: as long as an average reader needs for this description (lib/readingTime.ts).
      const readingMs =
        readingSecondsRef.current === READING_AUTO
          ? readingTimeMs(parseResponse(shown.text).answer)
          : readingSecondsRef.current * 1000;
      const reading = shown.status === 'done' && Date.now() - (shown.finishedAt ?? 0) < readingMs;
      if (video && isVideoReady(video)) {
        const frame = sampleMotionFrame(video, getCanvas(motionCanvasRef), motionBufferRef.current, MOTION_WIDTH, MOTION_HEIGHT);
        if (frame) {
          const share = detector.changeSince(frame);
          const pending = pendingEventRef.current;
          const action = decideMotion(share, !busy && !reading, pending ? pending.share : null);
          if (action === 'snapshot') {
            pendingEventRef.current = {
              frame: Uint8Array.from(frame),
              share,
              blob: captureUploadBlob(video, getCanvas(eventCanvasRef), cameraRotationRef.current)
            };
          } else if (action === 'send-now' || action === 'send-pending') {
            motionTriggeredRef.current = true;
            // Runs as soon as the model is free; repeated requests collapse into one.
            getRunner().requestRun(MOTION_MIN_GAP_MS);
          }
        }
      }
      timer = setTimeout(check, MOTION_CHECK_MS);
    };
    timer = setTimeout(check, 500);
    return () => clearTimeout(timer);
  }, [watchForMotion, getRunner]);

  const handleLockClick = () => {
    if (!isLocked) {
      setIsLocked(true);
      setFixedPrompt(prompt.trim() || lastUsedPrompt || defaultPrompt);
      if (!isPaused) {
        startLockLoop(lockIntervalSeconds, 1000);
      }
    } else {
      setIsLocked(false);
      getRunner().stopAuto();
    }
  };

  const handleMicClick = () => {
    if (!hasSpeechRecognitionSupport) {
      setIsVoiceActive(false);
      stopListening();
      return;
    }
    if (!isVoiceActive) {
      setIsVoiceActive(true);
      startListening();
    } else {
      setIsVoiceActive(false);
      stopListening();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isPaused) {
        getRunner().requestRun(DEBOUNCE_MS);
      }
    }
  };

  const togglePrompt = useCallback((promptKey: string) => {
    setOpenPrompts((prev) => ({ ...prev, [promptKey]: !prev[promptKey] }));
  }, []);

  const toggleSidebar = () => {
    setIsSidebarCollapsed((prev) => !prev);
  };

  const togglePause = () => {
    const next = !isPaused;
    isPausedRef.current = next;
    setIsPaused(next);
    if (next) {
      getRunner().stop();
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      stopListening();
    } else {
      if (isLocked) {
        startLockLoop(lockIntervalSeconds, 0);
      }
      if (voiceInputRef.current && isVoiceActive && permissionsGranted) {
        startListening();
      }
    }
  };

  // Space pauses and resumes, unless the user is typing or using a control or a dialog.
  const togglePauseRef = useRef(togglePause);
  useEffect(() => {
    togglePauseRef.current = togglePause;
  });
  const shortcutBlocked = isSettingsOpen || !permissionsGranted;
  useEffect(() => {
    if (shortcutBlocked) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, button, a, [contenteditable="true"], [role="dialog"]')) return;
      event.preventDefault();
      togglePauseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shortcutBlocked]);

  const applyFontScale = (nextScale: number) => {
    const clamped = Math.min(1.4, Math.max(0.8, Number(nextScale.toFixed(2))));
    setFontScale(clamped);
  };

  const increaseFont = () => applyFontScale(fontScale + 0.1);
  const decreaseFont = () => applyFontScale(fontScale - 0.1);

  // "Camera only" hides the panel entirely; the collapse button only hides it in the other views.
  const isPanelHidden = viewMode === 'camera' || isSidebarCollapsed;
  const panelWidth = viewMode === 'insights' ? insightsWidth : sidebarWidth;

  return (
    <LazyMotion features={domAnimation} strict>
    <ColourMarksContext.Provider value={colourMarks}>
    <ActivityBar />
    <div
      ref={appShellRef}
      className={`app-shell view-${viewMode} ${isPanelHidden ? 'sidebar-collapsed fullscreen-camera' : ''}`}
      style={
        {
          '--ui-font-scale': fontScale,
          // Space the open sidebar takes, so centered controls (prompt bar, font controls) stay clear of it.
          '--sidebar-offset': isPanelHidden ? '0px' : `${panelWidth + 32}px`
        } as CSSProperties
      }
    >
      <div className="camera-panel">
        <div className="glass-topbar">
          <div className="brand-mark" aria-label="Vision app logo">
            {/* Served as is: an animated GIF gains nothing from the image service, whose cache kept the old file. */}
            <Image src="/vision.gif" alt="Vision AI" width={100} height={100} loading="eager" unoptimized />
          </div>
        </div>

        <video
          data-tour="camera"
          ref={videoRef}
          autoPlay
          playsInline
          muted
          id="output_canvas"
          className={previewTransform.sideways ? 'is-sideways' : undefined}
          style={{ transform: previewTransform.transform }}
          onPlaying={() => {
            setIsCameraLive(true);
            setCameraStalled(false);
          }}
        />

        {permissionsGranted && !cameraEnabled && (
          <div className="camera-status" role="status">
            <p>The camera is off.</p>
            <p className="camera-status-hint">Nothing is captured or sent until it is on again.</p>
            <button className="permission-btn" onClick={() => void changeCameraEnabled(true)}>
              Turn camera on
            </button>
          </div>
        )}

        {permissionsGranted && cameraEnabled && !isCameraLive && (
          <div className="camera-status" role="status">
            <p>{cameraStalled ? 'The camera is on but no picture is arriving.' : 'Starting camera…'}</p>
            {cameraStalled && (
              <>
                <p className="camera-status-hint">Close other apps or tabs using the camera, then retry.</p>
                <button className="permission-btn" onClick={() => void startCamera(cameraDeviceIdRef.current)}>
                  Retry camera
                </button>
              </>
            )}
          </div>
        )}

        {/* Hidden during the tour so the controls it points at are visible; shown again afterwards. */}
        {!permissionsGranted &&  (
          <div id="permission-overlay">
            <div className="permission-card">
              <h2>{voiceInput ? 'Enable Camera & Microphone' : 'Enable Camera'}</h2>
              <p>{voiceInput ? 'Grant access to start live captions and voice input.' : 'Grant access to start live captions.'}</p>
              {permissionError && <p className="permission-error">{permissionError}</p>}
              <button className="permission-btn" onClick={requestAccess}>
                Allow access
              </button>
            </div>
          </div>
        )}

        {showTextControls && (
          <div className="top-controls" role="group" aria-label="Font size controls" data-tour="text-controls">
            <button className="font-btn" onClick={decreaseFont} aria-label="Decrease font size">
              A-
            </button>
            <button className="font-btn" onClick={increaseFont} aria-label="Increase font size">
              A+
            </button>
            <select
              className="font-select"
              value={fontScale}
              onChange={(e) => applyFontScale(Number(e.target.value))}
              aria-label="Select font size"
            >
              <option value={0.8}>Small</option>
              <option value={1}>Medium</option>
              <option value={1.2}>Large</option>
              <option value={1.4}>Extra Large</option>
            </select>
          </div>
        )}

        <div className="camera-hint" key={isLocked ? 'locked' : 'manual'}>
          <span>
            {!isLocked
              ? 'Manual mode: send to capture'
              : lockIntervalSeconds > 0
                ? `Lock mode: next picture ${formatWait(lockIntervalSeconds)} after each answer`
                : 'Lock mode: sends a picture when the scene changes'}
          </span>
        </div>

        {isSidebarCollapsed && viewMode !== 'camera' && (
          <button className="sidebar-fab" onClick={toggleSidebar} title="Open history" aria-label="Open history">
            <ChevronLeftIcon size={22} />
          </button>
        )}

        <div id="chat-container" className="footer-glass">
          <div id="options-div" className="footer-group" role="group" aria-label="Settings">
            <button className="action-btn settings-btn" onClick={openSettings} title="Settings" aria-label="Settings" data-tour="settings">
              <Glyph name="cog" />
            </button>
          </div>
          <span className="footer-divider" aria-hidden="true" />
          <button
            className={`pause-btn ${isPaused ? 'is-paused' : ''}`}
            onClick={togglePause}
            data-tour="pause"
            title={isPaused ? 'Resume (Space)' : 'Pause (Space)'}
            aria-pressed={isPaused}
            aria-keyshortcuts="Space"
          >
            <Glyph name={isPaused ? 'play' : 'pause'} />
            <span className="pause-label">{isPaused ? 'Resume' : 'Pause'}</span>
            <kbd className="pause-key" aria-hidden="true">Space</kbd>
          </button>
          <div id="input-group" data-tour="prompt">
            <textarea
              id="promptInput"
              placeholder="Enter your prompt here."
              rows={1}
              value={prompt}
              onChange={(e) => updatePrompt(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={isLocked || isPaused || !permissionsGranted}
            />
            {/* <button
              className={`mic-btn ${isListening ? 'listening' : ''} ${isPausedForGeneration ? 'processing' : ''}`}
              onClick={handleMicClick}
              title={
                !hasSpeechRecognitionSupport
                  ? 'Voice input unavailable in this browser'
                  : isLocked ? 'Voice Input disabled while locked' : 'Voice Input'
              }
              disabled={!permissionsGranted || isLocked || isPaused || !hasSpeechRecognitionSupport}
            >
              {isPausedForGeneration ? (
                <Glyph name="circle-notch" spin />
              ) : isVoiceActive ? (
                <Glyph name="microphone" />
              ) : (
                <Glyph name="microphone-slash" />
              )}
            </button> */}
          </div>

          <div className="action-buttons footer-group" role="group" aria-label="Send">
            <button
              className="action-btn lock-btn"
              data-tour="lock"
              onClick={handleLockClick}
              title={isLocked ? 'Unlock Prompt' : 'Lock Prompt'}
              aria-label={isLocked ? 'Unlock prompt' : 'Lock prompt'}
              aria-pressed={isLocked}
              disabled={!permissionsGranted || (!cameraEnabled && !isLocked)}
            >
              <Glyph name="lock" />
            </button>
            <button
              className="action-btn send-btn"
              data-tour="send"
              onClick={() => getRunner().requestRun(DEBOUNCE_MS)}
              disabled={isPaused || isGenerating || !permissionsGranted || !cameraEnabled}
              title={cameraEnabled ? 'Send' : 'The camera is off'}
              aria-label="Send"
            >
              <Glyph name="paper-plane" />
            </button>
          </div>
        </div>
      </div>

      <div className="toast-stack" aria-live="polite">
        <AnimatePresence>
          {toasts.map((toast) => (
            <m.div
              key={toast.id}
              className="toast"
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
            >
              <div className="toast-icon">
                <AlertTriangleIcon size={18} />
              </div>
              <div className="toast-message">{toast.message}</div>
              <button
                className="toast-dismiss"
                onClick={() => setToasts((prev) => prev.filter((item) => item.id !== toast.id))}
                aria-label="Dismiss notification"
              >
                <CloseIcon size={16} />
              </button>
            </m.div>
          ))}
        </AnimatePresence>
      </div>

      <aside
        id="caption-sidebar"
        data-tour="history"
        className={`${isPanelHidden ? 'collapsed' : ''} ${viewMode === 'insights' ? 'insights' : ''}`}
        style={{ width: isPanelHidden ? 0 : panelWidth }}
        aria-hidden={isPanelHidden}
      >
        {!isPanelHidden && viewMode !== 'insights' && (
          <div
            className="sidebar-resizer"
            onMouseDown={(event) => {
              event.preventDefault();
              isResizingRef.current = true;
              appShellRef.current?.classList.add('is-resizing');
            }}
          />
        )}
        <div className="sidebar-header">
          <h3>{viewMode === 'insights' ? 'History & context' : 'Prompt History'}</h3>
          <div className="sidebar-header-actions">
            <span className="sidebar-count">{captionHistory.length}</span>
            <button className="sidebar-toggle" onClick={toggleSidebar} title="Close history" aria-label="Close history">
              <ChevronRightIcon size={20} />
            </button>
          </div>
        </div>
        <div className="sidebar-body">
          {viewMode === 'insights' && <RagInsights />}
          <LiveCaptionCard chipAction={chipAction} onChip={handleChip} pinnedKeys={pinnedKeys} onTogglePin={handleTogglePin} />
          {pins.map((pin) => (
            <PinGroup
              key={pin.id}
              pin={pin}
              matches={matchesByPin.get(pin.id) ?? NO_MATCHES}
              isOpen={Boolean(openPins[pin.id])}
              onToggle={togglePinGroup}
              onUnpin={handleUnpin}
            />
          ))}
          {captionHistory.length === 0 ? (
            pins.length === 0 && <div className="sidebar-empty">No captions yet.</div>
          ) : (
            captionHistory.map((group) => (
              <SidebarGroup
                key={group.prompt}
                group={group}
                isOpen={Boolean(openPrompts[group.prompt])}
                onToggle={togglePrompt}
                pinnedKeys={pinnedKeys}
                pinTags={pinTags}
                onTogglePin={handleTogglePin}
              />
            ))
          )}
        </div>
      </aside>

      {settingsMounted && (
        <SettingsModal
          isOpen={isSettingsOpen}
          onClose={() => setIsSettingsOpen(false)}
          language={language}
          onLanguageChange={changeLanguage}
          fontScale={fontScale}
          onFontScaleChange={applyFontScale}
          useSceneContext={useSceneContext}
          onUseSceneContextChange={setUseSceneContext}
          chipAction={chipAction}
          onChipActionChange={setChipAction}
          colourMarks={colourMarks}
          onColourMarksChange={setColourMarks}
          lockIntervalSeconds={lockIntervalSeconds}
          onLockIntervalChange={changeLockInterval}
          defaultPrompt={defaultPrompt}
          onDefaultPromptChange={changeDefaultPrompt}
          voiceInput={voiceInput}
          onVoiceInputChange={changeVoiceInput}
          voiceSupported={hasSpeechRecognitionSupport}
          readingSeconds={readingSeconds}
          onReadingSecondsChange={setReadingSeconds}
          cameraEnabled={cameraEnabled}
          onCameraEnabledChange={(on) => void changeCameraEnabled(on)}
          cameras={cameras}
          cameraDeviceId={cameraDeviceId}
          onCameraDeviceChange={changeCameraDevice}
          cameraMirror={cameraMirror}
          onCameraMirrorChange={setCameraMirror}
          cameraRotation={cameraRotation}
          onCameraRotationChange={setCameraRotation}
          viewMode={viewMode}
          onViewModeChange={changeViewMode}
          showTextControls={showTextControls}
          onShowTextControlsChange={setShowTextControls}
        />
      )}


      
    </div>
    </ColourMarksContext.Provider>
    </LazyMotion>
  );
}
