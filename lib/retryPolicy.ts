/**
 * Decides when the capture loop tries again after a failed frame, and what the user is told.
 *
 * A backend that does not answer (browser timeout, or 502/503/504 from our server) is usually
 * overloaded: retrying at once only adds to its queue, so the wait doubles after each failure,
 * up to a minute, and the user sees why captions stopped. Other errors keep the old behaviour:
 * a few quick silent retries, then a message.
 */

export type CaptureFailure =
  | { kind: 'timeout' }
  /** `detail` is technical text shown only with errors other than an unavailable backend. */
  | { kind: 'http'; status: number; message: string; detail?: string }
  | { kind: 'network'; message: string };

export type RetryPlan = {
  delayMs: number;
  /** Message for the user, or null to retry silently. */
  toast: string | null;
  /** Value of the consecutive-failure counter for the next failure. */
  nextAttempt: number;
};

const BACKOFF_START_MS = 5000;
const BACKOFF_MAX_MS = 60000;
const QUICK_RETRIES = 3;
const QUICK_RETRY_MS = 1000;
const ERROR_RETRY_MS = 5000;
const BACKEND_GATEWAY_STATUSES = new Set([502, 503, 504]);
const NOT_RESPONDING = 'The vision backend is not responding.';

export function planRetry(failure: CaptureFailure, attempt: number): RetryPlan {
  const backendUnavailable =
    failure.kind === 'timeout' || (failure.kind === 'http' && BACKEND_GATEWAY_STATUSES.has(failure.status));

  if (backendUnavailable) {
    const delayMs = Math.min(BACKOFF_START_MS * 2 ** attempt, BACKOFF_MAX_MS);
    const reason = failure.kind === 'http' && failure.message ? failure.message : NOT_RESPONDING;
    return { delayMs, toast: `${reason} Retrying in ${delayMs / 1000} s.`, nextAttempt: attempt + 1 };
  }

  if (attempt < QUICK_RETRIES) {
    return { delayMs: QUICK_RETRY_MS, toast: null, nextAttempt: attempt + 1 };
  }
  const detail = failure.kind === 'http' ? failure.detail ?? '' : '';
  return { delayMs: ERROR_RETRY_MS, toast: `Caption error: ${failure.message}${detail}`, nextAttempt: 0 };
}
