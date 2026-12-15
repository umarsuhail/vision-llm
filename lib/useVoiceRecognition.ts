// Voice recognition hook for speech-to-text
import { useEffect, useRef, useState, useCallback } from 'react';

interface VoiceRecognitionCallbacks {
  onStart?: () => void;
  onEnd?: () => void;
  onResult?: (transcript: string, isFinal: boolean) => void;
  onError?: (error: string) => void;
}

interface SpeechRecognitionEvent extends Event {
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [index: number]: {
        transcript: string;
      };
    };
  };
}

interface SpeechRecognitionErrorEvent extends Event {
  error: string;
}

interface ISpeechRecognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
}

interface WindowWithSpeech extends Window {
  SpeechRecognition?: new () => ISpeechRecognition;
  webkitSpeechRecognition?: new () => ISpeechRecognition;
}

/**
 * Wraps the browser SpeechRecognition API.
 *
 * One recognition instance is created per language. Callbacks are read through a ref, so
 * callers can pass fresh closures on every render without the instance being torn down and
 * recreated (which previously happened on every render and kept the microphone in a
 * start/abort loop).
 */
export function useVoiceRecognition(callbacks: VoiceRecognitionCallbacks = {}) {
  const recognitionRef = useRef<ISpeechRecognition | null>(null);
  const callbacksRef = useRef(callbacks);
  const isListeningRef = useRef(false);
  const isStartingRef = useRef(false);
  const resumeAfterLanguageChangeRef = useRef(false);
  const [isListening, setIsListening] = useState(false);
  const [language, setLanguage] = useState('en-US');

  useEffect(() => {
    callbacksRef.current = callbacks;
  });

  const startListening = useCallback(() => {
    const recognition = recognitionRef.current;
    if (!recognition || isListeningRef.current || isStartingRef.current) return;
    isStartingRef.current = true;
    try {
      recognition.start();
    } catch {
      isStartingRef.current = false;
      callbacksRef.current.onError?.('start-failed');
    }
  }, []);

  const stopListening = useCallback(() => {
    const recognition = recognitionRef.current;
    if (!recognition || (!isListeningRef.current && !isStartingRef.current)) return;
    recognition.stop();
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const windowWithSpeech = window as unknown as WindowWithSpeech;
    const SpeechRecognition = windowWithSpeech.SpeechRecognition || windowWithSpeech.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.lang = language;

    recognition.onstart = () => {
      isStartingRef.current = false;
      isListeningRef.current = true;
      setIsListening(true);
      callbacksRef.current.onStart?.();
    };

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      const lastResult = event.results[event.results.length - 1];
      if (!lastResult) return;
      callbacksRef.current.onResult?.(lastResult[0].transcript, lastResult.isFinal);
    };

    recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
      isStartingRef.current = false;
      callbacksRef.current.onError?.(event.error);
    };

    recognition.onend = () => {
      isStartingRef.current = false;
      isListeningRef.current = false;
      setIsListening(false);
      callbacksRef.current.onEnd?.();
    };

    recognitionRef.current = recognition;

    if (resumeAfterLanguageChangeRef.current) {
      resumeAfterLanguageChangeRef.current = false;
      startListening();
    }

    return () => {
      // Detach handlers first so tearing down does not trigger an onEnd-driven restart.
      recognition.onstart = null;
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      recognition.abort();
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
      }
      isStartingRef.current = false;
      isListeningRef.current = false;
      setIsListening(false);
    };
  }, [language, startListening]);

  const changeLanguage = useCallback((lang: string) => {
    if (lang === language) return;
    const wasListening = isListeningRef.current || isStartingRef.current;
    resumeAfterLanguageChangeRef.current = wasListening;
    // The effect above recreates the recognizer for the new language and resumes if needed.
    setLanguage(lang);
  }, [language]);

  return {
    isListening,
    startListening,
    stopListening,
    changeLanguage,
    language
  };
}
