import { listModels } from '@/lib/openaiApi';
import { OLLAMA, requireApiKey } from '@/lib/server/vision';

/** OpenAI-compatible model list (some SDKs and tools ask for it first): the one model served here. */
export async function GET(request: Request) {
  return requireApiKey(request) ?? Response.json(listModels(OLLAMA.model));
}
