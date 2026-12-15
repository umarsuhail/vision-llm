import { handleGenerate } from '@/lib/server/vision';

/**
 * The camera page's endpoint: `image` + `prompt` as multipart form data in, the caption out as
 * streamed plain text. No API key, since the page itself calls it; other machines use the
 * key-protected /api/v1/describe or /v1/chat/completions instead.
 */
export async function POST(request: Request) {
  return handleGenerate(request);
}
