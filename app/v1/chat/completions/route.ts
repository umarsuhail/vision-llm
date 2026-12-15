import { prepareChatRequest, openAiError } from '@/lib/openaiApi';
import { OLLAMA, PROVIDER, apiError, gate, gateResponse, requireApiKey, serializeError } from '@/lib/server/vision';

/**
 * OpenAI-compatible chat endpoint for other machines, so any OpenAI SDK can use the vision model
 * here by setting its base URL to http://<this machine>:3011/v1 and its API key to a key from
 * VISION_API_KEYS. Images go in as base64 data URLs (`image_url`). Streaming works.
 *
 * Requests are passed to Ollama's own OpenAI-compatible endpoint, through the same one-at-a-time
 * gate as the camera page.
 */
export async function POST(request: Request) {
  const denied = requireApiKey(request);
  if (denied) return denied;

  if (PROVIDER !== 'ollama') {
    return openAiError(503, 'This endpoint needs the local Ollama model, but VISION_PROVIDER is not "ollama".');
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return openAiError(400, 'The body must be JSON.');
  }
  const prepared = prepareChatRequest(body, OLLAMA.model, OLLAMA.numPredict ?? 512);
  if (!prepared.ok) return openAiError(400, prepared.error);

  const url = `${OLLAMA.baseUrl.replace(/\/+$/, '')}/v1/chat/completions`;
  try {
    const result = await gate.forward(
      (signal) =>
        fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(prepared.body),
          signal
        }),
      request.signal
    );
    return gateResponse(result, apiError);
  } catch (error) {
    console.error('[v1/chat/completions] Unhandled error', serializeError(error));
    return openAiError(500, 'Unexpected server error.');
  }
}
