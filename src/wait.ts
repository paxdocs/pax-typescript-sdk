/**
 * Waiting helpers shared by `orders.waitForFill()` and `markets.waitForSettlement()`.
 *
 * REST is the source of truth: a wait ends only on a state read back over REST. A WebSocket
 * push (when a connected `PaxWSClient` is passed) only wakes the poll loop early, because pushes
 * are best-effort and can be missed across a reconnect.
 */

import { PaxError, PaxRateLimitError, PaxServerError } from "./errors.js";

/**
 * A failure a wait rides out: 429, 5xx, or no HTTP answer at all (network error, request
 * timeout). An API error with a status (400, 401, 404, ...) is not; it is thrown.
 */
export function isTransientWaitError(e: unknown): boolean {
  if (e instanceof PaxRateLimitError || e instanceof PaxServerError) return true;
  return !(e instanceof PaxError);
}

/** Thrown when a wait reaches its `timeoutMs`. `last` is the most recent state read. */
export class PaxWaitTimeoutError extends PaxError {
  readonly last: unknown;
  constructor(what: string, timeoutMs: number, last: unknown) {
    super({ code: "WAIT_TIMEOUT", message: `${what} did not finish within ${timeoutMs} ms`, httpStatus: 0 });
    this.name = "PaxWaitTimeoutError";
    this.last = last;
  }
}

/** Thrown when the caller's AbortSignal fires. */
export class PaxWaitAbortedError extends PaxError {
  constructor(what: string) {
    super({ code: "WAIT_ABORTED", message: `${what}: aborted`, httpStatus: 0 });
    this.name = "PaxWaitAbortedError";
  }
}

export interface WaitLoopOptions<S> {
  what: string;
  /** One authoritative read. Returns the state and whether it is final. */
  read: () => Promise<{ state: S; done: boolean }>;
  intervalMs: number;
  /** 0 = no limit. */
  timeoutMs: number;
  signal?: AbortSignal;
  /** Registers a wake-up callback (e.g. on a WS push); returns an unregister function. */
  subscribe?: (wake: () => void) => () => void;
}

/** Poll `read` until it reports done, the timeout passes or the signal aborts. */
export async function waitLoop<S>(o: WaitLoopOptions<S>): Promise<S> {
  const started = Date.now();
  let last: S | undefined;
  let wake: (() => void) | null = null;
  const unsubscribe = o.subscribe ? o.subscribe(() => wake?.()) : () => {};
  try {
    for (;;) {
      if (o.signal?.aborted) throw new PaxWaitAbortedError(o.what);
      const r = await o.read();
      last = r.state;
      if (r.done) return r.state;
      const left = o.timeoutMs > 0 ? o.timeoutMs - (Date.now() - started) : Infinity;
      if (left <= 0) throw new PaxWaitTimeoutError(o.what, o.timeoutMs, last);
      await new Promise<void>((resolve) => {
        let t: ReturnType<typeof setTimeout> | null = null;
        const done = () => {
          if (t) clearTimeout(t);
          o.signal?.removeEventListener("abort", done);
          wake = null;
          resolve();
        };
        wake = done;
        t = setTimeout(done, Math.min(o.intervalMs, left));
        o.signal?.addEventListener("abort", done, { once: true });
      });
    }
  } finally {
    unsubscribe();
  }
}
