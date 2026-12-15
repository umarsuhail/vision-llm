import test from 'node:test';
import assert from 'node:assert/strict';
import { listModels, openAiError, prepareChatRequest } from '../lib/openaiApi.ts';

const MODEL = 'llama3.2-vision:11b';
const message = { role: 'user', content: 'What is in this image?' };

test('prepareChatRequest always uses the served model, whatever the caller asked for', () => {
  const prepared = prepareChatRequest({ model: 'gpt-4o', messages: [message] }, MODEL, 512);
  assert.equal(prepared.ok, true);
  assert.equal(prepared.body.model, MODEL);
  assert.deepEqual(prepared.body.messages, [message]);
});

test('prepareChatRequest keeps the caller’s options and adds a length limit when none is given', () => {
  const withLimit = prepareChatRequest({ messages: [message], stream: true, temperature: 0.2, max_tokens: 50 }, MODEL, 512);
  assert.equal(withLimit.body.stream, true);
  assert.equal(withLimit.body.temperature, 0.2);
  assert.equal(withLimit.body.max_tokens, 50);
  assert.equal(prepareChatRequest({ messages: [message] }, MODEL, 512).body.max_tokens, 512);
});

test('prepareChatRequest rejects bodies without messages', () => {
  for (const body of [null, 'text', [], {}, { messages: [] }, { messages: 'hi' }]) {
    const prepared = prepareChatRequest(body, MODEL, 512);
    assert.equal(prepared.ok, false, JSON.stringify(body));
    assert.match(prepared.error, /messages/);
  }
});

test('listModels returns the served model in the OpenAI list format', () => {
  assert.deepEqual(listModels(MODEL), {
    object: 'list',
    data: [{ id: MODEL, object: 'model', created: 0, owned_by: 'local' }]
  });
});

test('openAiError uses the error shape OpenAI SDKs read', async () => {
  const response = openAiError(401, 'Missing or wrong API key.', 'invalid_api_key');
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), {
    error: { message: 'Missing or wrong API key.', type: 'invalid_request_error', code: 'invalid_api_key' }
  });
});
