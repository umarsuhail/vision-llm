import { handleGenerate, requireApiKey } from '@/lib/server/vision';

/**
 * For other machines: the same as the camera page's /api/generate (multipart `image` + `prompt`
 * in, streamed plain-text caption out), but only with an API key from VISION_API_KEYS.
 *
 *   curl -N -H "Authorization: Bearer <key>" -F image=@photo.jpg -F "prompt=What is in my hand?" \
 *     http://<this machine>:3011/api/v1/describe
 */
export async function POST(request: Request) {
  return requireApiKey(request) ?? handleGenerate(request);
}
