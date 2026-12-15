import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChatRequest, callOllama, ndjsonToText, readFrame, VisionInputError } from '../lib/ollama.ts';

const encoder = new TextEncoder();

/** A byte stream that delivers `chunks` (strings or byte arrays) one read at a time. */
const streamOf = (chunks) =>
  new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(typeof chunk === 'string' ? encoder.encode(chunk) : chunk);
      controller.close();
    }
  });

const readAll = async (stream) => {
  const decoder = new TextDecoder();
  let text = '';
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
};

const line = (value) => `${JSON.stringify(value)}\n`;
const piece = (content) => line({ message: { role: 'assistant', content }, done: false });

const config = { baseUrl: 'http://127.0.0.1:11434', model: 'llama3.2-vision:11b', keepAlive: '30m', numPredict: 512 };
const frame = { imageBase64: 'AQID', prompt: 'What is in my hand?' };

test('readFrame returns the image as base64 and the prompt', async () => {
  const form = new FormData();
  form.append('image', new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }), 'image.jpg');
  form.append('prompt', '  What is in my hand?  ');
  assert.deepEqual(await readFrame(form), { imageBase64: 'AQID', prompt: 'What is in my hand?' });
});

test('readFrame rejects a form without an image', async () => {
  const form = new FormData();
  form.append('prompt', 'hello');
  await assert.rejects(readFrame(form), VisionInputError);
});

test('readFrame rejects an empty image', async () => {
  const form = new FormData();
  form.append('image', new Blob([]), 'image.jpg');
  await assert.rejects(readFrame(form), VisionInputError);
});

test('readFrame falls back to a default prompt when none is sent', async () => {
  const form = new FormData();
  form.append('image', new Blob([new Uint8Array([1])]), 'image.jpg');
  const { prompt } = await readFrame(form);
  assert.ok(prompt.length > 0);
});

test('buildChatRequest sends one streamed user message with the image', () => {
  assert.deepEqual(buildChatRequest({ ...config, instruction: '' }, frame), {
    model: 'llama3.2-vision:11b',
    stream: true,
    keep_alive: '30m',
    messages: [{ role: 'user', content: 'What is in my hand?', images: ['AQID'] }],
    options: { num_predict: 512 }
  });
});

test('buildChatRequest frames the request as a camera task, so the model does not refuse it', () => {
  const content = (c) => buildChatRequest(c, { ...frame, prompt: 'find if there any life threatening scenarios' }).messages[0].content;
  const framed = content(config);
  assert.match(framed, /camera/i);
  assert.ok(framed.endsWith('find if there any life threatening scenarios'), framed);
  assert.equal(content({ ...config, instruction: 'Be brief.' }), 'Be brief.\n\nRequest: find if there any life threatening scenarios');
});

test('ndjsonToText passes on only the generated text', async () => {
  const source = streamOf([piece('A person '), piece('holds a cup.'), line({ done: true, eval_count: 5 })]);
  assert.equal(await readAll(ndjsonToText(source)), 'A person holds a cup.');
});

test('ndjsonToText copes with lines and characters split across chunks', async () => {
  const bytes = encoder.encode(piece('Café ☕') + piece(' ok') + line({ done: true }));
  // Split inside a JSON line and inside the multi-byte ☕.
  const cut1 = 10;
  const cut2 = bytes.indexOf(0xe2) + 1;
  const source = streamOf([bytes.slice(0, cut1), bytes.slice(cut1, cut2), bytes.slice(cut2)]);
  assert.equal(await readAll(ndjsonToText(source)), 'Café ☕ ok');
});

test('ndjsonToText reads a last line that has no newline', async () => {
  const source = streamOf([piece('one'), JSON.stringify({ message: { content: ' two' }, done: true })]);
  assert.equal(await readAll(ndjsonToText(source)), 'one two');
});

test('ndjsonToText reports the final statistics', async () => {
  let stats = null;
  const source = streamOf([piece('x'), line({ done: true, eval_count: 50, eval_duration: 1_000_000_000 })]);
  await readAll(ndjsonToText(source, { onDone: (s) => (stats = s) }));
  assert.equal(stats.eval_count, 50);
});

test('ndjsonToText fails the stream when Ollama reports an error mid-answer', async () => {
  const source = streamOf([piece('partial'), line({ error: 'model runner has unexpectedly stopped' })]);
  await assert.rejects(readAll(ndjsonToText(source)), /model runner has unexpectedly stopped/);
});

test('callOllama posts to /api/chat and streams plain text back', async () => {
  let seen = null;
  const fakeFetch = async (url, init) => {
    seen = { url, init };
    return new Response(streamOf([piece('Hello'), line({ done: true })]), {
      headers: { 'content-type': 'application/x-ndjson' }
    });
  };
  const response = await callOllama({ ...config, fetch: fakeFetch }, frame, new AbortController().signal);
  assert.equal(seen.url, 'http://127.0.0.1:11434/api/chat');
  assert.equal(seen.init.method, 'POST');
  assert.deepEqual(JSON.parse(seen.init.body), buildChatRequest(config, frame));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/plain/);
  assert.equal(await response.text(), 'Hello');
});

test('callOllama passes the abort signal on, so a cut call stops generating', async () => {
  let signal = null;
  const fakeFetch = async (_url, init) => {
    signal = init.signal;
    return new Response(streamOf([line({ done: true })]));
  };
  const controller = new AbortController();
  await callOllama({ ...config, fetch: fakeFetch }, frame, controller.signal);
  assert.equal(signal, controller.signal);
});

test('callOllama turns a missing model into a 502 that says how to install it', async () => {
  const fakeFetch = async () => Response.json({ error: 'model "llama3.2-vision:11b" not found, try pulling it first' }, { status: 404 });
  const response = await callOllama({ ...config, fetch: fakeFetch }, frame, new AbortController().signal);
  assert.equal(response.status, 502);
  const body = await response.json();
  assert.match(body.error, /ollama pull llama3\.2-vision:11b/);
});

test('callOllama turns other Ollama errors into a 502 with Ollama’s message', async () => {
  const fakeFetch = async () => Response.json({ error: 'out of memory' }, { status: 500 });
  const response = await callOllama({ ...config, fetch: fakeFetch }, frame, new AbortController().signal);
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /out of memory/);
});

test('callOllama lets connection errors through, for the route to report', async () => {
  const fakeFetch = async () => {
    throw new TypeError('fetch failed');
  };
  await assert.rejects(callOllama({ ...config, fetch: fakeFetch }, frame, new AbortController().signal), /fetch failed/);
});

test('ndjsonToText stops a reply that keeps repeating itself, which also stops Ollama generating', async () => {
  let cancelled = false;
  let pulls = 0;
  const source = new ReadableStream({
    pull(controller) {
      pulls++;
      controller.enqueue(encoder.encode(pulls === 1 ? piece('I see a desk. ') : piece('In : ) ')));
      if (pulls > 500) controller.close();
    },
    cancel() {
      cancelled = true;
    }
  });
  let looped = false;
  const text = await readAll(ndjsonToText(source, { onLoop: () => (looped = true) }));
  // The cancel travels back to the source right after the reply ends.
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(looped, true);
  assert.equal(cancelled, true, 'the request to Ollama is cancelled');
  assert.ok(pulls < 100, `stopped after ${pulls} pieces`);
  assert.ok(text.startsWith('I see a desk. In : ) '));
});

test('callOllama hands the hooks on to the stream', async () => {
  let stats = null;
  const fakeFetch = async () => new Response(streamOf([piece('Hi'), line({ done: true, eval_count: 3 })]));
  const response = await callOllama({ ...config, fetch: fakeFetch }, frame, new AbortController().signal, {
    onDone: (s) => (stats = s)
  });
  assert.equal(await response.text(), 'Hi');
  assert.equal(stats.eval_count, 3);
});

test('keep-alive: days become hours, since Ollama only understands h, m, s (the "1d" error seen in the app)', async () => {
  const { normalizeKeepAlive } = await import('../lib/ollama.ts');
  assert.deepEqual(normalizeKeepAlive('1d'), { value: '24h' });
  assert.deepEqual(normalizeKeepAlive(' 2D '), { value: '48h' });
  assert.deepEqual(normalizeKeepAlive('1.5d'), { value: '36h' });
});

test('keep-alive: plain numbers and -1 are sent as seconds, which Ollama accepts ("-1" as text it rejects)', async () => {
  const { normalizeKeepAlive } = await import('../lib/ollama.ts');
  assert.deepEqual(normalizeKeepAlive('-1'), { value: -1 });
  assert.deepEqual(normalizeKeepAlive('3600'), { value: 3600 });
  assert.deepEqual(normalizeKeepAlive('0'), { value: 0 });
});

test('keep-alive: valid durations pass through unchanged', async () => {
  const { normalizeKeepAlive } = await import('../lib/ollama.ts');
  for (const value of ['20m', '30m', '24h', '90s', '1h30m', '500ms']) {
    assert.deepEqual(normalizeKeepAlive(value), { value }, value);
  }
});

test('keep-alive: nothing set uses the default; anything else falls back to it with a warning', async () => {
  const { normalizeKeepAlive } = await import('../lib/ollama.ts');
  assert.deepEqual(normalizeKeepAlive(undefined), { value: '30m' });
  assert.deepEqual(normalizeKeepAlive(''), { value: '30m' });
  const bad = normalizeKeepAlive('one week');
  assert.equal(bad.value, '30m');
  assert.match(bad.warning, /one week/);
});

test('a numeric keep-alive is sent as a number', () => {
  assert.equal(buildChatRequest({ ...config, keepAlive: -1 }, frame).keep_alive, -1);
});
