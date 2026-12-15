/**
 * The OpenAI-compatible part of the API (/v1/chat/completions, /v1/models), so any OpenAI SDK can
 * use the vision model on this machine by changing its base URL. Requests are passed to Ollama's
 * own OpenAI-compatible endpoint; this module only checks and adjusts them.
 */

type Prepared = { ok: true; body: Record<string, unknown> } | { ok: false; error: string };

/**
 * Checks a chat request and points it at the served model: callers often send an OpenAI model
 * name ("gpt-4o"), which Ollama does not have. Everything else (stream, temperature, images as
 * base64 data URLs…) passes through. Without max_tokens, `defaultMaxTokens` applies, so one call
 * cannot hold the GPU for minutes.
 */
export function prepareChatRequest(body: unknown, model: string, defaultMaxTokens: number): Prepared {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'The body must be a JSON object with a "messages" array.' };
  }
  const request = body as Record<string, unknown>;
  if (!Array.isArray(request.messages) || request.messages.length === 0) {
    return { ok: false, error: '"messages" must be a non-empty array.' };
  }
  return {
    ok: true,
    body: {
      ...request,
      model,
      ...(request.max_tokens === undefined ? { max_tokens: defaultMaxTokens } : {})
    }
  };
}

export const listModels = (model: string) => ({
  object: 'list',
  data: [{ id: model, object: 'model', created: 0, owned_by: 'local' }]
});

/** An error in the shape OpenAI SDKs read (`error.message`). */
export const openAiError = (status: number, message: string, code: string | null = null) =>
  Response.json({ error: { message, type: 'invalid_request_error', code } }, { status });
