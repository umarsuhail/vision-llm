/**
 * Server-side access to the vision model, shared by every endpoint: the camera page's
 * /api/generate, and the key-protected API for other machines (/api/v1/describe,
 * /v1/chat/completions). All of them go through one BackendGate, so the GPU works on one request
 * at a time and outside callers queue with the camera's frames instead of overloading it.
 */
import { NextResponse } from 'next/server';
import { BackendGate, type BackendCall, type ForwardResult } from '@/lib/backendGate';
import { callOllama, normalizeKeepAlive, readFrame, VisionInputError, type OllamaConfig, type OllamaStats, type StreamHooks } from '@/lib/ollama';
import { isValidApiKey, parseApiKeys, readApiKey } from '@/lib/apiKey';
import { openAiError } from '@/lib/openaiApi';

/**
 * Where frames go:
 * - `ollama` (default): a vision model served by Ollama on this machine (OLLAMA_URL, OLLAMA_MODEL).
 * - `remote`: the external vision backend at VISION_API_URL, which takes the browser's form as is.
 */
export const PROVIDER = (process.env.VISION_PROVIDER ?? 'ollama').trim().toLowerCase();

const keepAlive = normalizeKeepAlive(process.env.OLLAMA_KEEP_ALIVE);
if (keepAlive.warning) console.warn(`[generate] ${keepAlive.warning}`);

export const OLLAMA: OllamaConfig = {
  baseUrl: process.env.OLLAMA_URL || 'http://127.0.0.1:11434',
  model: process.env.OLLAMA_MODEL || 'llama3.2-vision:11b',
  keepAlive: keepAlive.value,
  numPredict: Number(process.env.OLLAMA_NUM_PREDICT ?? 512) || undefined,
  // Unset: the built-in camera-task instruction. Set to empty to send prompts exactly as typed.
  instruction: process.env.OLLAMA_INSTRUCTION
};
const remoteUrl = process.env.VISION_API_URL;

/**
 * A caller gets a 504 if the model has not started answering within this time, including time
 * spent waiting for an earlier request. Keep it below the browser's own limit (RESPONSE_TIMEOUT_MS
 * in app/page.tsx, 120 s), or the browser gives up first and the user never sees why.
 */
const UPSTREAM_TIMEOUT_MS = Number(process.env.VISION_UPSTREAM_TIMEOUT_MS ?? 60_000);
/** A model call still running after this long is cut, so a hung model cannot block every later frame. */
const BACKEND_MAX_BUSY_MS = Number(process.env.VISION_BACKEND_MAX_BUSY_MS ?? 300_000);
/** A model taking longer than this to start answering is logged as slow. */
const SLOW_LOG_MS = 15_000;
/** How many model calls may run at the same time. The model handles one image at a time. */
const QUEUE_CONCURRENCY = Math.max(1, Number(process.env.REQUEST_QUEUE_CONCURRENCY ?? 1));
/** Below this generation speed the local model is probably running on the CPU instead of the GPU. */
const SLOW_TOKENS_PER_SECOND = 10;

// One gate per server process (kept on globalThis so dev-mode reloads don't create a second one).
const globalForGate = globalThis as unknown as { __visionGate?: BackendGate };
export const gate =
  globalForGate.__visionGate ??
  (globalForGate.__visionGate = new BackendGate({
    concurrency: QUEUE_CONCURRENCY,
    responseTimeoutMs: UPSTREAM_TIMEOUT_MS,
    maxBusyMs: BACKEND_MAX_BUSY_MS,
    slowMs: SLOW_LOG_MS
  }));

const modelLabel = PROVIDER === 'remote' ? 'vision backend' : 'local vision model';

const logOllamaStats = (stats: OllamaStats) => {
  const loadSeconds = (stats.load_duration ?? 0) / 1e9;
  if (loadSeconds >= 1) {
    console.info(`[generate] Ollama loaded ${OLLAMA.model} in ${loadSeconds.toFixed(1)} s.`);
  }
  const tokens = stats.eval_count ?? 0;
  const seconds = (stats.eval_duration ?? 0) / 1e9;
  if (tokens >= 10 && seconds > 0 && tokens / seconds < SLOW_TOKENS_PER_SECOND) {
    console.warn(
      `[generate] ${OLLAMA.model} generated only ${(tokens / seconds).toFixed(1)} tokens/s. ` +
        'It may be running on the CPU: check `ollama ps` and `nvidia-smi`.'
    );
  }
};

const OLLAMA_HOOKS: StreamHooks = {
  onDone: logOllamaStats,
  onLoop: () => console.warn(`[generate] ${OLLAMA.model} kept repeating itself; the answer was cut off there.`)
};

export const serializeError = (error: unknown) => {
  if (error instanceof Error) {
    const anyError = error as Error & { cause?: unknown; code?: string };
    return {
      name: error.name,
      message: error.message,
      stack: error.stack,
      code: anyError.code,
      cause: anyError.cause
    };
  }
  if (typeof error === 'object' && error !== null) {
    return { ...error } as Record<string, unknown>;
  }
  return { message: String(error) };
};

/** How an endpoint words its errors: the app's `{ error, detail }`, or OpenAI's `{ error: { message } }`. */
export type ErrorBody = (status: number, message: string, detail?: unknown) => Response;

const appError: ErrorBody = (status, error, detail) => NextResponse.json({ error, detail }, { status });

/** Turns what the gate returned into the response for the caller. */
export function gateResponse(result: ForwardResult, errorBody: ErrorBody): Response {
  switch (result.kind) {
    case 'response': {
      const headers = new Headers({ 'cache-control': 'no-store' });
      const contentType = result.response.headers.get('content-type');
      if (contentType) headers.set('content-type', contentType);
      return new Response(result.body, {
        status: result.response.status,
        statusText: result.response.statusText,
        headers
      });
    }
    case 'timeout': {
      const limit = Math.round(UPSTREAM_TIMEOUT_MS / 1000);
      const message =
        result.phase === 'queue'
          ? `The ${modelLabel} is still busy with an earlier request after ${limit} s.`
          : `The ${modelLabel} did not answer within ${limit} s.`;
      return errorBody(504, message, { phase: result.phase, waitedMs: result.waitedMs });
    }
    case 'client-gone':
      // Nobody is waiting for a body.
      return new Response(null, { status: 499 });
    case 'error': {
      const message =
        PROVIDER === 'ollama'
          ? `Could not reach the local vision model at ${OLLAMA.baseUrl}. Is Ollama running?`
          : 'Could not reach the vision backend.';
      console.error(`[generate] ${message}`, { typeofError: typeof result.error, error: result.error });
      return errorBody(502, message, { typeofError: typeof result.error, error: serializeError(result.error) });
    }
  }
}

const configError = (error: string) => {
  console.error(`[generate] ${error}`);
  return appError(500, error, { typeofError: 'string', error });
};

/**
 * One frame: the form the camera page sends (`image` + `prompt`) in, the caption out as streamed
 * plain text. Used by /api/generate and the key-protected /api/v1/describe.
 */
export async function handleGenerate(request: Request): Promise<Response> {
  try {
    if (PROVIDER !== 'ollama' && PROVIDER !== 'remote') {
      return configError(`VISION_PROVIDER must be "ollama" or "remote", not "${PROVIDER}".`);
    }
    if (PROVIDER === 'remote' && !remoteUrl) {
      return configError('VISION_API_URL is not configured.');
    }

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch (error) {
      console.error('[generate] Invalid form data', { typeofError: typeof error, error });
      return appError(400, 'Invalid form data. Send multipart/form-data with an "image" file and a "prompt".', {
        typeofError: typeof error,
        error
      });
    }

    let call: BackendCall;
    if (PROVIDER === 'ollama') {
      let frame;
      try {
        frame = await readFrame(formData);
      } catch (error) {
        if (error instanceof VisionInputError) return appError(400, error.message);
        throw error;
      }
      call = (signal) => callOllama(OLLAMA, frame, signal, OLLAMA_HOOKS);
    } else {
      const url = remoteUrl!;
      call = (signal) => fetch(url, { method: 'POST', body: formData, signal });
    }

    // The gate keeps the model reserved until it has really finished this frame, even if the
    // caller leaves or times out first, so frames never pile up on a slow model.
    return gateResponse(await gate.forward(call, request.signal), appError);
  } catch (error) {
    console.error('[generate] Unhandled error', { typeofError: typeof error, error });
    return appError(500, 'Unexpected server error.', { typeofError: typeof error, error: serializeError(error) });
  }
}

/** OpenAI-style errors for the API endpoints. */
export const apiError: ErrorBody = (status, message) => openAiError(status, message);

/**
 * Lets a request to the API through only with a key from VISION_API_KEYS. Returns the response to
 * send instead (401, or 503 when no keys are set, which keeps the API off by default), or null.
 */
export function requireApiKey(request: Request): Response | null {
  const keys = parseApiKeys(process.env.VISION_API_KEYS);
  if (keys.length === 0) {
    return openAiError(503, 'The API is turned off on this server. Set VISION_API_KEYS in .env to turn it on.', 'api_disabled');
  }
  if (!isValidApiKey(readApiKey(request.headers), keys)) {
    return openAiError(401, 'Missing or wrong API key. Send it as "Authorization: Bearer <key>".', 'invalid_api_key');
  }
  return null;
}
