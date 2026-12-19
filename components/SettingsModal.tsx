'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Glyph } from '@/components/Glyph';
import type { GlyphName } from '@/components/Glyph';
import { BUILT_IN_DEFAULT_PROMPT, CAMERA_ROTATIONS, LOCK_INTERVAL_CHOICES, MAX_DEFAULT_PROMPT_LENGTH, READING_AUTO, READING_TIME_CHOICES, formatReadingTime, formatWait } from '@/lib/settings';
import { PROMPT_PRESETS } from '@/lib/promptPresets';
import type { CameraRotation, ChipAction, ViewMode } from '@/lib/settings';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: string;
  onLanguageChange: (lang: string) => void;
  fontScale: number;
  onFontScaleChange: (scale: number) => void;
  useSceneContext: boolean;
  onUseSceneContextChange: (value: boolean) => void;
  chipAction: ChipAction;
  onChipActionChange: (value: ChipAction) => void;
  /** Colour risky, reminder and important words in captions. */
  colourMarks: boolean;
  onColourMarksChange: (on: boolean) => void;
  lockIntervalSeconds: number;
  onLockIntervalChange: (seconds: number) => void;
  defaultPrompt: string;
  onDefaultPromptChange: (prompt: string) => void;
  voiceInput: boolean;
  onVoiceInputChange: (on: boolean) => void;
  /** False when this browser has no speech recognition. */
  voiceSupported: boolean;
  /** Automatic lock mode: minimum seconds each description stays on screen (0 = off). */
  readingSeconds: number;
  onReadingSecondsChange: (seconds: number) => void;
  cameraEnabled: boolean;
  onCameraEnabledChange: (on: boolean) => void;
  /** The cameras on this device (names are known only after camera access). */
  cameras: Array<{ deviceId: string; label: string }>;
  /** The chosen camera; empty = the browser's default. */
  cameraDeviceId: string;
  onCameraDeviceChange: (deviceId: string) => void;
  cameraMirror: boolean;
  onCameraMirrorChange: (on: boolean) => void;
  cameraRotation: CameraRotation;
  onCameraRotationChange: (rotation: CameraRotation) => void;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  showTextControls: boolean;
  onShowTextControlsChange: (value: boolean) => void;
}

const VIEW_OPTIONS: Array<{ value: ViewMode; title: string; short: string; icon: GlyphName; description: string }> = [
  { value: 'standard', title: 'Standard', short: 'Standard', icon: 'table-columns', description: 'Camera with your prompts and answers on the side.' },
  { value: 'camera', title: 'Camera only', short: 'Camera', icon: 'expand', description: 'Full-screen camera. History is hidden.' },
  {
    value: 'insights',
    title: 'History & context',
    short: 'History',
    icon: 'clock-rotate-left',
    description: 'A wide panel with every answer and how it was made, including earlier captions used.'
  }
];

const CHIP_OPTIONS: Array<{ value: ChipAction; title: string; short: string; icon: GlyphName; description: string }> = [
  {
    value: 'highlight',
    title: 'Highlight it',
    short: 'Highlight',
    icon: 'highlighter',
    description: 'Marks where the current caption mentions the object. Nothing is sent to the model.'
  },
  {
    value: 'ask',
    title: 'Ask about it',
    short: 'Ask',
    icon: 'circle-question',
    description: 'Takes a new picture and asks about that object. The answer is added as a new caption.'
  },
  {
    value: 'elaborate',
    title: 'Add detail to the caption',
    short: 'Add detail',
    icon: 'plus',
    description: 'Looks at the same picture again and adds a section about that object under the caption. The caption itself is kept, so it never gets shorter.'
  }
];

const SIZE_PRESETS: Array<{ label: string; value: number }> = [
  { label: 'Small', value: 0.8 },
  { label: 'Medium', value: 1 },
  { label: 'Large', value: 1.2 },
  { label: 'Extra Large', value: 1.4 }
];

const LANGUAGES: Array<{ value: string; label: string }> = [
  { value: 'en-US', label: 'English (US)' },
  { value: 'en-GB', label: 'English (UK)' },
  { value: 'es-ES', label: 'Español' },
  { value: 'fr-FR', label: 'Français' },
  { value: 'de-DE', label: 'Deutsch' },
  { value: 'it-IT', label: 'Italiano' },
  { value: 'pt-BR', label: 'Português (BR)' },
  { value: 'ja-JP', label: '日本語' },
  { value: 'zh-CN', label: '中文 (简体)' }
];

type CardTone = 'sky' | 'green' | 'amber' | 'violet' | 'muted';

/** One settings widget: icon, title, a one-line summary of the current values, then the controls. */
function SettingsCard({
  icon,
  title,
  summary,
  tone,
  wide = false,
  children
}: {
  icon: GlyphName;
  title: string;
  summary: string;
  tone: CardTone;
  wide?: boolean;
  children: ReactNode;
}) {
  const id = `settings-card-${title.toLowerCase().replace(/\W+/g, '-')}`;
  return (
    <section className={`settings-card tone-${tone}${wide ? ' wide' : ''}`} aria-labelledby={id}>
      <header className="settings-card-head">
        <span className="settings-card-icon" aria-hidden="true">
          <Glyph name={icon} />
        </span>
        <div className="settings-card-titles">
          <h3 id={id} className="settings-card-title">
            {title}
          </h3>
          <p className="settings-card-summary">{summary}</p>
        </div>
      </header>
      <div className="settings-card-body">{children}</div>
    </section>
  );
}

/** A longer explanation, folded away so the cards stay compact. */
function Hint({ children }: { children: ReactNode }) {
  return (
    <details className="setting-more">
      <summary>
        <Glyph name="circle-info" /> More about this
      </summary>
      <p>{children}</p>
    </details>
  );
}

export function Switch({
  label,
  description,
  checked,
  onChange
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="switch-row">
      <div className="switch-text">
        <span className="switch-label">{label}</span>
        <span className="switch-description">{description}</span>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        className={`switch ${checked ? 'on' : ''}`}
        onClick={() => onChange(!checked)}
      >
        <span className="switch-thumb" />
      </button>
    </div>
  );
}

/**
 * The prompt used when the prompt box is empty. Saved when the field loses focus (so a half-typed
 * prompt is never used); Reset brings back the built-in one. Keyed by the saved value, so it
 * starts from what is saved each time it appears.
 */
function DefaultPromptField({ value, onCommit }: { value: string; onCommit: (prompt: string) => void }) {
  const [draft, setDraft] = useState(value);
  return (
    <div className="setting-item">
      <label htmlFor="defaultPrompt" className="setting-item-label">
        Default prompt
      </label>
      <div className="setting-buttons" role="group" aria-label="Preset prompts">
        {PROMPT_PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            className={`setting-chip ${value === preset.prompt ? 'active' : ''}`}
            aria-pressed={value === preset.prompt}
            title={preset.prompt}
            onClick={() => onCommit(preset.prompt)}
          >
            {preset.label}
          </button>
        ))}
      </div>
      <textarea
        id="defaultPrompt"
        className="setting-textarea"
        rows={2}
        maxLength={MAX_DEFAULT_PROMPT_LENGTH}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft.trim() !== value) onCommit(draft);
        }}
      />
      <div className="setting-row-between">
        <p className="setting-hint">Used when the prompt box is empty. Pick a preset or write your own.</p>
        <button
          type="button"
          className="setting-chip"
          disabled={value === BUILT_IN_DEFAULT_PROMPT && draft === value}
          onClick={() => onCommit(BUILT_IN_DEFAULT_PROMPT)}
        >
          Reset
        </button>
      </div>
    </div>
  );
}

const SCREEN_GUIDE: Array<{ icon: GlyphName; name: string; what: string }> = [
  { icon: 'video', name: 'Camera view', what: 'The live picture. One still picture is taken from it each time you ask.' },
  { icon: 'text-height', name: 'A− / A+ (top)', what: 'Text size. Can be hidden in Settings → Layout.' },
  { icon: 'keyboard', name: 'Prompt box', what: 'Type a question. Left empty, the default prompt from Settings → Answers is used.' },
  { icon: 'paper-plane', name: 'Send', what: 'Takes one picture now and asks.' },
  { icon: 'lock', name: 'Lock', what: 'Keeps asking with the same prompt: whenever the scene changes, or at the wait set in Settings → Lock mode.' },
  { icon: 'pause', name: 'Pause / Resume', what: 'Stops pictures and listening until pressed again. The Space bar does the same.' },
  { icon: 'gear', name: 'Settings', what: 'The gear opens this page.' },
  {
    icon: 'list',
    name: 'Right panel',
    what: 'The top card is the current answer with object chips. Below it: pinned answers, then older answers grouped by prompt.'
  }
];

/** The guide shown on the How to tab. */
function HowTo() {
  return (
    <div className="howto">
      <p className="howto-intro">
        Vision AI looks at your camera and answers questions about what it sees. It sends one picture at a time to
        the vision model and shows the answer on the right.
      </p>
      <div className="howto-grid">
        <section className="settings-card tone-sky">
          <h4 className="howto-heading">What&rsquo;s on the screen</h4>
          <dl className="screen-guide">
            {SCREEN_GUIDE.map((item) => (
              <div key={item.name} className="screen-guide-row">
                <dt>
                  <Glyph name={item.icon} /> {item.name}
                </dt>
                <dd>{item.what}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="settings-card tone-green">
          <h4 className="howto-heading">Step by step</h4>
          <ol className="howto-steps">
            <li>
              <strong>Allow access.</strong> Press <em>Allow access</em> and let the browser use the camera (and the
              microphone if you want voice input).
            </li>
            <li>
              <strong>Ask about the picture.</strong> Type a question, for example &ldquo;What am I holding?&rdquo;,
              and press Enter or Send. Leave it empty to use the default prompt.
            </li>
            <li>
              <strong>Keep watching with Lock.</strong> Lock keeps your prompt and asks again when the scene changes.
              Each description stays on screen long enough to read it.
            </li>
            <li>
              <strong>Pause</strong> with the big button or the Space bar when you need the picture to stop.
            </li>
            <li>
              <strong>Focus on one thing.</strong> Tap a chip under the answer to highlight, ask about or add detail
              about that object (set in Answers).
            </li>
            <li>
              <strong>Pin what matters.</strong> The pin on an answer keeps it at the top of the panel and lists later
              answers that mention the same things.
            </li>
          </ol>
        </section>
        <section className="settings-card tone-violet">
          <h4 className="howto-heading">What is &ldquo;context&rdquo;?</h4>
          <p>
            When you ask a <em>question</em>, the app adds your pinned answers and the few answers from the last 30
            minutes that match it, so the model stays consistent. The current picture always comes first. Plain
            descriptions never use context. Switch it off under <em>Answers</em>; the <em>History</em> view shows
            what was used for each answer.
          </p>
          <h4 className="howto-heading">Good to know</h4>
          <ul className="howto-list">
            <li>Camera and voice only work over HTTPS (or via localhost on the same computer).</li>
            <li>Voice input works in Chrome and Edge and needs an internet connection.</li>
            <li>If the picture has not changed, the previous answer is reused instantly instead of asking again.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}


export default function SettingsModal({
  isOpen,
  onClose,
  language,
  onLanguageChange,
  fontScale,
  onFontScaleChange,
  useSceneContext,
  onUseSceneContextChange,
  chipAction,
  onChipActionChange,
  colourMarks,
  onColourMarksChange,
  lockIntervalSeconds,
  onLockIntervalChange,
  defaultPrompt,
  onDefaultPromptChange,
  voiceInput,
  onVoiceInputChange,
  voiceSupported,
  readingSeconds,
  onReadingSecondsChange,
  cameraEnabled,
  onCameraEnabledChange,
  cameras,
  cameraDeviceId,
  onCameraDeviceChange,
  cameraMirror,
  onCameraMirrorChange,
  cameraRotation,
  onCameraRotationChange,
  viewMode,
  onViewModeChange,
  showTextControls,
  onShowTextControlsChange,
}: SettingsModalProps) {
  const [tab, setTab] = useState<'settings' | 'howto'>('settings');

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const view = VIEW_OPTIONS.find((option) => option.value === viewMode) ?? VIEW_OPTIONS[0];
  const chip = CHIP_OPTIONS.find((option) => option.value === chipAction) ?? CHIP_OPTIONS[0];
  const preset = PROMPT_PRESETS.find((p) => p.prompt === defaultPrompt);
  const languageLabel = LANGUAGES.find((l) => l.value === language)?.label ?? language;

  const layoutSummary = `${view.title} · ${Math.round(fontScale * 100)}% text`;
  const cameraSummary = cameraEnabled
    ? ['On', cameraMirror ? 'Mirrored' : 'Not mirrored', cameraRotation ? `Turned ${cameraRotation}°` : ''].filter(Boolean).join(' · ')
    : 'Off';
  const lockSummary =
    lockIntervalSeconds === 0
      ? `Automatic · ${readingSeconds === 0 ? 'No' : formatReadingTime(readingSeconds)} reading time`
      : `Every ${formatWait(lockIntervalSeconds)} after an answer`;
  const promptName = preset ? preset.label : defaultPrompt === BUILT_IN_DEFAULT_PROMPT ? 'Built-in prompt' : 'Custom prompt';
  const answersSummary = `${promptName} · Chips: ${chip.short}${useSceneContext ? ' · Context on' : ''}`;
  const voiceSummary = !voiceSupported ? 'Not available in this browser' : voiceInput ? `On · ${languageLabel}` : 'Off';

  return (
    <div className="modal settings-overlay" onClick={onClose}>
      <div className="modal-content settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header settings-header">
          <div className="settings-heading">
            <span className="settings-heading-icon" aria-hidden="true">
              <Glyph name="gear" />
            </span>
            <div>
              <h2 id="settings-title">Settings</h2>
              <p className="settings-subtitle">Changes are saved as soon as you make them.</p>
            </div>
          </div>
          <div className="settings-tabs" role="tablist" aria-label="Settings sections">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'settings'}
              className={`settings-tab ${tab === 'settings' ? 'active' : ''}`}
              onClick={() => setTab('settings')}
            >
              <Glyph name="sliders" /> Settings
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'howto'}
              className={`settings-tab ${tab === 'howto' ? 'active' : ''}`}
              onClick={() => setTab('howto')}
            >
              <Glyph name="circle-question" /> How to
            </button>
          </div>
          <button className="close-btn" onClick={onClose} aria-label="Close settings" title="Close (Esc)">
            &times;
          </button>
        </div>

        <div className="modal-body settings-body">
          {tab === 'howto' ? (
            <HowTo />
          ) : (
            <div className="settings-cards">
              <SettingsCard icon="table-columns" title="Layout" summary={layoutSummary} tone="sky">
                <div className="setting-item">
                  <span className="setting-item-label" id="viewLabel">
                    View
                  </span>
                  <div className="segmented" role="radiogroup" aria-labelledby="viewLabel">
                    {VIEW_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={viewMode === option.value}
                        title={option.description}
                        className={`segmented-option ${viewMode === option.value ? 'active' : ''}`}
                        onClick={() => onViewModeChange(option.value)}
                      >
                        <Glyph name={option.icon} />
                        <span>{option.short}</span>
                      </button>
                    ))}
                  </div>
                  <p className="setting-hint">{view.description}</p>
                </div>
                <div className="setting-item">
                  <label htmlFor="fontScale" className="setting-item-label">
                    Text size
                  </label>
                  <div className="setting-slider-row">
                    <span className="slider-end small" aria-hidden="true">A</span>
                    <input
                      id="fontScale"
                      className="setting-slider"
                      type="range"
                      min={0.8}
                      max={1.4}
                      step={0.05}
                      value={fontScale}
                      onChange={(e) => onFontScaleChange(Number(e.target.value))}
                      aria-label="Adjust text size"
                    />
                    <span className="slider-end" aria-hidden="true">A</span>
                    <span className="setting-value">{Math.round(fontScale * 100)}%</span>
                  </div>
                  <div className="setting-buttons">
                    {SIZE_PRESETS.map((sizePreset) => (
                      <button
                        key={sizePreset.value}
                        type="button"
                        className={`setting-chip ${Math.abs(fontScale - sizePreset.value) < 0.01 ? 'active' : ''}`}
                        onClick={() => onFontScaleChange(sizePreset.value)}
                      >
                        {sizePreset.label}
                      </button>
                    ))}
                  </div>
                </div>
                <Switch
                  label="Text size buttons on screen"
                  description="A− / A+ at the top of the camera."
                  checked={showTextControls}
                  onChange={onShowTextControlsChange}
                />
              </SettingsCard>

              <SettingsCard icon="camera" title="Camera" summary={cameraSummary} tone={cameraEnabled ? 'green' : 'muted'}>
                <Switch
                  label="Camera"
                  description={cameraEnabled ? 'On.' : 'Off: nothing is captured or sent.'}
                  checked={cameraEnabled}
                  onChange={onCameraEnabledChange}
                />
                <div className="setting-item">
                  <label htmlFor="cameraSelect" className="setting-item-label">
                    Camera to use
                  </label>
                  <select
                    id="cameraSelect"
                    value={cameraDeviceId}
                    disabled={!cameraEnabled}
                    onChange={(e) => onCameraDeviceChange(e.target.value)}
                  >
                    <option value="">Default camera</option>
                    {cameras.map((camera) => (
                      <option key={camera.deviceId} value={camera.deviceId}>
                        {camera.label}
                      </option>
                    ))}
                    {cameraDeviceId && !cameras.some((camera) => camera.deviceId === cameraDeviceId) && (
                      <option value={cameraDeviceId}>Saved camera (not connected)</option>
                    )}
                  </select>
                </div>
                <Switch
                  label="Mirror the picture"
                  description="On screen only. The model always gets the real image."
                  checked={cameraMirror}
                  onChange={onCameraMirrorChange}
                />
                <div className="setting-item">
                  <span className="setting-item-label" id="rotationLabel">
                    Rotate the picture
                  </span>
                  <div className="segmented" role="radiogroup" aria-labelledby="rotationLabel">
                    {CAMERA_ROTATIONS.map((rotation) => (
                      <button
                        key={rotation}
                        type="button"
                        role="radio"
                        aria-checked={cameraRotation === rotation}
                        className={`segmented-option ${cameraRotation === rotation ? 'active' : ''}`}
                        onClick={() => onCameraRotationChange(rotation)}
                      >
                        <span>{rotation === 0 ? 'None' : `${rotation}°`}</span>
                      </button>
                    ))}
                  </div>
                  <Hint>For a camera mounted sideways or upside down. The model gets the turned picture too.</Hint>
                </div>
              </SettingsCard>

              <SettingsCard icon="lock" title="Lock mode" summary={lockSummary} tone="amber">
                <div className="setting-item">
                  <span className="setting-item-label" id="lockIntervalLabel">
                    Next picture
                  </span>
                  <div className="setting-buttons" role="radiogroup" aria-labelledby="lockIntervalLabel">
                    {LOCK_INTERVAL_CHOICES.map((seconds) => (
                      <button
                        key={seconds}
                        type="button"
                        role="radio"
                        aria-checked={lockIntervalSeconds === seconds}
                        className={`setting-chip ${lockIntervalSeconds === seconds ? 'active' : ''}`}
                        onClick={() => onLockIntervalChange(seconds)}
                      >
                        {seconds === 0 ? 'Automatic' : formatWait(seconds)}
                      </button>
                    ))}
                  </div>
                  <Hint>
                    {lockIntervalSeconds === 0
                      ? 'Makes an update when something moves or the scene changes. A thin bar at the top shows while an update is being made; the current description stays readable until the update replaces it. Nothing is sent while the scene stays still.'
                      : `Waits ${formatWait(lockIntervalSeconds)} after each answer before taking the next picture, so there is time to read it.`}
                  </Hint>
                </div>
                {lockIntervalSeconds === 0 && (
                  <div className="setting-item">
                    <span className="setting-item-label" id="readingTimeLabel">
                      Reading time
                    </span>
                    <div className="setting-buttons" role="radiogroup" aria-labelledby="readingTimeLabel">
                      {READING_TIME_CHOICES.map((seconds) => (
                        <button
                          key={seconds}
                          type="button"
                          role="radio"
                          aria-checked={readingSeconds === seconds}
                          className={`setting-chip ${readingSeconds === seconds ? 'active' : ''}`}
                          onClick={() => onReadingSecondsChange(seconds)}
                        >
                          {formatReadingTime(seconds)}
                        </button>
                      ))}
                    </div>
                    <Hint>
                      {readingSeconds === READING_AUTO
                        ? 'Each description stays as long as an average reader needs for its length (238 words a minute, 2 to 30 s: about 4 s for a short sentence, 15 s for a paragraph). Anything that happens meanwhile is captured at that moment and described when the time is up.'
                        : readingSeconds === 0
                        ? 'Each change replaces the description as soon as the next one is ready. With a fast model this can be too quick to read.'
                        : `Each description stays at least ${formatWait(readingSeconds)}. Anything that happens meanwhile (someone walking past, an object moved) is captured at that moment and described when the time is up.`}
                    </Hint>
                  </div>
                )}
              </SettingsCard>

              <SettingsCard icon="comment-dots" title="Answers" summary={answersSummary} tone="violet" wide>
                <div className="settings-card-columns">
                  <DefaultPromptField key={defaultPrompt} value={defaultPrompt} onCommit={onDefaultPromptChange} />
                  <div className="settings-card-stack">
                    <div className="setting-item">
                      <span className="setting-item-label" id="chipActionLabel">
                        When you tap a chip under the caption
                      </span>
                      <div className="segmented" role="radiogroup" aria-labelledby="chipActionLabel">
                        {CHIP_OPTIONS.map((option) => (
                          <button
                            key={option.value}
                            type="button"
                            role="radio"
                            aria-checked={chipAction === option.value}
                            title={option.description}
                            className={`segmented-option ${chipAction === option.value ? 'active' : ''}`}
                            onClick={() => onChipActionChange(option.value)}
                          >
                            <Glyph name={option.icon} />
                            <span>{option.short}</span>
                          </button>
                        ))}
                      </div>
                      <p className="setting-hint">{chip.description}</p>
                    </div>
                    <Switch
                      label="Colour highlights"
                      description="Risky words in red, reminders in blue, important ones in purple. Known objects stay amber."
                      checked={colourMarks}
                      onChange={onColourMarksChange}
                    />
                    <Switch
                      label="Use earlier captions as context"
                      description="Questions also get your pins and matching answers from the last 30 minutes."
                      checked={useSceneContext}
                      onChange={onUseSceneContextChange}
                    />
                  </div>
                </div>
              </SettingsCard>

              <SettingsCard icon="microphone" title="Voice" summary={voiceSummary} tone={voiceInput && voiceSupported ? 'green' : 'muted'}>
                <Switch
                  label="Voice input"
                  description={voiceSupported ? 'Speak your prompt instead of typing it.' : 'This browser has no speech recognition.'}
                  checked={voiceInput && voiceSupported}
                  onChange={onVoiceInputChange}
                />
                {voiceSupported && (
                  <Hint>Uses the browser’s online speech service, so audio leaves this computer. Off: the microphone is not used.</Hint>
                )}
                {voiceInput && voiceSupported && (
                  <div className="setting-item">
                    <label htmlFor="langSelect" className="setting-item-label">
                      Recognition language
                    </label>
                    <select id="langSelect" value={language} onChange={(e) => onLanguageChange(e.target.value)}>
                      {LANGUAGES.map((l) => (
                        <option key={l.value} value={l.value}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </SettingsCard>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
