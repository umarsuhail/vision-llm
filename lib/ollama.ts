/**
 * Runs a frame through a vision model served by a local Ollama (https://ollama.com) instead of a
 * remote backend.
 *
 * The browser keeps sending the same form (`image` + `prompt`) and keeps reading a plain-text
 * stream, so the page needs no changes: this module turns the form into an Ollama `/api/chat`
 * request and Ollama's NDJSON stream back into plain text.
 *
 * Unlike the old Flask backend, Ollama stops generating when its HTTP request is aborted.
 */
import { findDegeneration } from './repetition.ts';

export type OllamaConfig = {
  /** Where Ollama listens, for example `http://127.0.0.1:11434`. */
  baseUrl: string;
  /** An installed vision model, for example `llama3.2-vision:11b`. */
  model: string;
  /**
   * How long Ollama keeps the model in GPU memory after the last frame: a duration (`30m`, `24h`)
   * or seconds as a number (`-1` = forever). See normalizeKeepAlive for what .env may contain.
   */
  keepAlive?: string | number;
  /** Upper limit on tokens per caption, so one frame cannot hold the GPU for long. */
  numPredict?: number;
  /**
   * Put before every request. Without it, llama3.2-vision reads requests such as "find any life
   * threatening scenarios" as being about the user, refuses, and then often loops. Empty = none.
   * Defaults to DEFAULT_INSTRUCTION.
   */
  instruction?: string;
  fetch?: typeof fetch;
};

export type Frame = { imageBase64: string; prompt: string };

/** Statistics from Ollama's last stream line. Durations are in nanoseconds. */
export type OllamaStats = {
  total_duration?: number;
  load_duration?: number;
  prompt_eval_count?: number;
  eval_count?: number;
  eval_duration?: number;
  done_reason?: string;
};

export const DEFAULT_KEEP_ALIVE = '30m';

/** A duration Ollama understands: numbers with ns, us, ms, s, m or h, e.g. "20m", "1h30m". */
const OLLAMA_DURATION = /^(?:\d+(?:\.\d+)?(?:ns|us|µs|ms|s|m|h))+$/;
const DAYS = /^(\d+(?:\.\d+)?)d$/i;
const SECONDS = /^-?\d+(?:\.\d+)?$/;

/**
 * Turns OLLAMA_KEEP_ALIVE from .env into what Ollama accepts. Ollama reads durations with Go's
 * parser, which has no days ("1d" fails every request) and needs a unit on text ("-1" fails), so:
 * days become hours, plain numbers (and -1 = forever) are sent as numbers of seconds, and anything
 * else falls back to the default with a warning instead of breaking every frame.
 */
export function normalizeKeepAlive(raw: string | undefined): { value: string | number; warning?: string } {
  const text = (raw ?? '').trim();
  if (!text) return { value: DEFAULT_KEEP_ALIVE };
  if (SECONDS.test(text)) return { value: Number(text) };
  const days = DAYS.exec(text);
  if (days) return { value: `${Number(days[1]) * 24}h` };
  if (OLLAMA_DURATION.test(text)) return { value: text };
  return {
    value: DEFAULT_KEEP_ALIVE,
    warning: `OLLAMA_KEEP_ALIVE="${text}" is not a duration Ollama understands (use e.g. 20m, 24h, 2d or -1); using ${DEFAULT_KEEP_ALIVE}.`
  };
}

/** The browser sent something that is not a frame; answer 400 without touching the model. */
export class VisionInputError extends Error {
  name = 'VisionInputError';
}

const DEFAULT_PROMPT = 'Describe this image.';

/**
 * Chosen by comparing wordings on llama3.2-vision, 12 tries each: a gentler wording gave 3 refusals
 * or "I cannot see images" replies, this one about 1, and the last sentence stops most captions from
 * talking about "the camera feed" or "the request". The model can still refuse now and then; the
 * page marks such answers as unusable (lib/captionText.ts).
 */
export const DEFAULT_INSTRUCTION =
  "You are the vision system of a live safety camera. Look only at this image and answer the operator's " +
  'request about what is visible. Do not mention the camera, the operator or the request.';

/** The text the model sees: the camera-task instruction, then the operator's request. */
export const framePrompt = (prompt: string, instruction: string = DEFAULT_INSTRUCTION): string =>
  instruction.trim() ? `${instruction.trim()}\n\nRequest: ${prompt}` : prompt;

/** Reads the image and prompt the page sends to `/api/generate`. */
export async function readFrame(formData: FormData): Promise<Frame> {
  const image = formData.get('image');
  if (!image || typeof image === 'string') throw new VisionInputError('No image provided');
  const bytes = Buffer.from(await image.arrayBuffer());
  if (bytes.length === 0) throw new VisionInputError('The image is empty');
  const prompt = formData.get('prompt');
  const text = typeof prompt === 'string' ? prompt.trim() : '';
  return { imageBase64: bytes.toString('base64'), prompt: text || DEFAULT_PROMPT };
}

export function buildChatRequest(config: OllamaConfig, frame: Frame) {
  return {
    model: config.model,
    stream: true,
    ...(config.keepAlive ? { keep_alive: config.keepAlive } : {}),
    messages: [
      { role: 'user', content: framePrompt(frame.prompt, config.instruction), images: [frame.imageBase64] }
    ],
    ...(config.numPredict ? { options: { num_predict: config.numPredict } } : {})
  };
}

type StreamLine = OllamaStats & {
  message?: { content?: string };
  done?: boolean;
  error?: string;
};

export type StreamHooks = {
  /** Gets the statistics from Ollama's final line. */
  onDone?: (stats: OllamaStats) => void;
  /** Called when the reply was cut off because the model kept repeating itself. */
  onLoop?: () => void;
};

/** How much of the reply is kept to look for loops, and how often (in new characters) to look. */
const LOOP_WINDOW = 2000;
const LOOP_CHECK_EVERY = 24;

/**
 * Turns Ollama's NDJSON chat stream into the caption text alone. An `error` line fails the stream.
 * A reply that starts repeating itself is ended there, which cancels the request to Ollama and so
 * stops it generating.
 */
export function ndjsonToText(source: ReadableStream<Uint8Array>, hooks: StreamHooks = {}): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let pending = '';
  let recent = '';
  let sinceCheck = 0;
  let stopped = false;

  /** Returns false once the reply has been cut off. */
  const handle = (raw: string, controller: TransformStreamDefaultController<Uint8Array>): boolean => {
    const text = raw.trim();
    if (!text) return true;
    let parsed: StreamLine;
    try {
      parsed = JSON.parse(text) as StreamLine;
    } catch {
      throw new Error(`Unexpected reply from Ollama: ${text.slice(0, 200)}`);
    }
    if (parsed.error) throw new Error(`Ollama: ${parsed.error}`);
    const content = parsed.message?.content;
    if (content) {
      controller.enqueue(encoder.encode(content));
      recent = (recent + content).slice(-LOOP_WINDOW);
      sinceCheck += content.length;
      if (sinceCheck >= LOOP_CHECK_EVERY) {
        sinceCheck = 0;
        if (findDegeneration(recent) !== -1) {
          stopped = true;
          hooks.onLoop?.();
          controller.terminate();
          return false;
        }
      }
    }
    if (parsed.done) hooks.onDone?.(parsed);
    return true;
  };

  return source.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        if (stopped) return;
        pending += decoder.decode(chunk, { stream: true });
        let newline = pending.indexOf('\n');
        while (newline !== -1) {
          const keepGoing = handle(pending.slice(0, newline), controller);
          pending = pending.slice(newline + 1);
          if (!keepGoing) return;
          newline = pending.indexOf('\n');
        }
      },
      flush(controller) {
        if (stopped) return;
        pending += decoder.decode();
        handle(pending, controller);
        pending = '';
      }
    })
  );
}

const failure = (error: string, status: number) =>
  Response.json({ error, detail: { ollamaStatus: status } }, { status: 502 });

/**
 * Sends one frame to Ollama. Resolves with a plain-text streaming response once Ollama starts
 * answering, or a 502 JSON error when Ollama refuses the request (missing model, out of memory).
 * Connection errors are thrown, as `fetch` does. `signal` aborts the call and stops generation.
 */
export async function callOllama(
  config: OllamaConfig,
  frame: Frame,
  signal: AbortSignal,
  hooks: StreamHooks = {}
): Promise<Response> {
  const doFetch = config.fetch ?? fetch;
  const url = `${config.baseUrl.replace(/\/+$/, '')}/api/chat`;
  const response = await doFetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(buildChatRequest(config, frame)),
    signal
  });

  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const body = (await response.json()) as { error?: string };
      if (body?.error) message = body.error;
    } catch {
      // not JSON; keep the status
    }
    if (response.status === 404 && /not found/i.test(message)) {
      return failure(
        `The vision model ${config.model} is not installed. Run: ollama pull ${config.model}`,
        response.status
      );
    }
    return failure(`The local vision model failed: ${message}`, response.status);
  }

  if (!response.body) return failure('The local vision model sent an empty reply.', response.status);

  return new Response(ndjsonToText(response.body, hooks), {
    status: 200,
    headers: { 'content-type': 'text/plain; charset=utf-8' }
  });
}
