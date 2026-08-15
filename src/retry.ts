/**
 * Retry logic with exponential backoff for transient failures.
 *
 * Policy (matches docs.predictasiax.com/errors#retry-policy):
 *   - 4xx except 429: DO NOT retry.
 *   - 429: respect Retry-After header, otherwise exp backoff.
 *   - 500/502/504: retry with exp backoff.
 *   - 503 READ_ONLY_MODE / CIRCUIT_BREAKER_OPEN: do not retry.
 */

import { PaxError, PaxRateLimitError, PaxReadOnlyModeError } from "./errors.js";

/** True for AbortError / TimeoutError from AbortController-based cancellation. */
function isAbortLike(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: string }).name;
  return name === "AbortError" || name === "TimeoutError";
}

/**
 * True for a transport-layer fetch failure that's genuinely retriable —
 * DNS failure, refused connection, TLS handshake, socket reset. Node's
 * `fetch` throws a `TypeError` for these. A plain `Error` from our own
 * code (e.g. mergeHeaders CRLF guard, buildBaseUrl validation) is NOT
 * retriable and must propagate immediately.
 */
function isTransientNetworkError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  // Node's undici throws TypeError('fetch failed') for network issues.
  return err instanceof TypeError;
}

/** Full-jitter exponential backoff. */
export function computeBackoff(attempt: number, base = 1.0, cap = 60.0, jitter = true): number {
  const exp = Math.min(cap, base * Math.pow(2, attempt));
  return jitter ? Math.random() * exp : exp;
}

const sleep = (seconds: number): Promise<void> => new Promise((res) => setTimeout(res, seconds * 1000));

export async function runWithRetry<T>(
  fn: () => Promise<T>,
  opts: {
    maxAttempts?: number;
    retryableStatuses?: number[];
    onRetry?: (attempt: number, error: Error) => void;
  } = {},
): Promise<T> {
  const maxAttempts = opts.maxAttempts ?? 5;
  const retryable = new Set(opts.retryableStatuses ?? [429, 500, 502, 504]);

  let lastErr: unknown = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      if (isAbortLike(e)) throw e;
      if (e instanceof PaxReadOnlyModeError) throw e;
      if (e instanceof PaxRateLimitError) {
        if (attempt >= maxAttempts - 1) throw e;
        const wait = e.retryAfter ?? computeBackoff(attempt);
        opts.onRetry?.(attempt + 1, e);
        await sleep(wait);
        continue;
      }
      if (e instanceof PaxError) {
        if (!retryable.has(e.httpStatus) || attempt >= maxAttempts - 1) throw e;
        opts.onRetry?.(attempt + 1, e);
        await sleep(computeBackoff(attempt));
        continue;
      }
      // Non-Pax error: only retry genuine transport failures. Client-side
      // config errors (bad header, bad URL, bad JSON) propagate immediately —
      // no amount of retries will heal them.
      if (!isTransientNetworkError(e)) throw e;
      if (attempt >= maxAttempts - 1) throw e;
      opts.onRetry?.(attempt + 1, e as Error);
      await sleep(computeBackoff(attempt));
    }
  }
  throw lastErr as Error;
}
