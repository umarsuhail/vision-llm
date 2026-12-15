/**
 * API keys for the endpoints other machines call (/v1/chat/completions, /v1/models,
 * /api/v1/describe). Keys come from VISION_API_KEYS in .env, comma-separated, so a key can be
 * replaced without cutting off everyone at once.
 */
import { createHash, timingSafeEqual } from 'node:crypto';

export const parseApiKeys = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((key) => key.trim())
    .filter(Boolean);

/** The key from "Authorization: Bearer <key>" (what OpenAI SDKs send) or "X-API-Key: <key>". */
export const readApiKey = (headers: Headers): string | null => {
  const bearer = /^\s*bearer\s+(\S+)\s*$/i.exec(headers.get('authorization') ?? '');
  if (bearer) return bearer[1];
  const header = headers.get('x-api-key')?.trim();
  return header || null;
};

const digest = (value: string) => createHash('sha256').update(value).digest();

/** Compares in constant time, so response timing does not reveal how much of a key was right. */
export const isValidApiKey = (key: string | null, keys: readonly string[]): boolean => {
  if (!key) return false;
  const given = digest(key);
  let valid = false;
  for (const candidate of keys) {
    if (timingSafeEqual(given, digest(candidate))) valid = true;
  }
  return valid;
};
