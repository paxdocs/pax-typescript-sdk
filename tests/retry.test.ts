import { describe, expect, it, vi } from "vitest";
import {
  PaxRateLimitError,
  PaxReadOnlyModeError,
  PaxServerError,
  PaxValidationError,
} from "../src/errors.js";
import { computeBackoff, runWithRetry } from "../src/retry.js";

describe("retry", () => {
  it("computeBackoff bounded [0, cap]", () => {
    for (let a = 0; a < 6; a++) {
      const v = computeBackoff(a, 1, 60, true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(60);
    }
  });

  it("no-jitter backoff grows", () => {
    expect(computeBackoff(3, 1, 60, false)).toBeGreaterThan(computeBackoff(0, 1, 60, false));
  });

  it("retries after transient 500", async () => {
    let n = 0;
    const fn = vi.fn(async () => {
      n++;
      if (n < 3) throw new PaxServerError({ code: "INTERNAL_ERROR", message: "oops", httpStatus: 500 });
      return "ok";
    });
    const result = await runWithRetry(fn, { maxAttempts: 5 });
    expect(result).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("no retry on validation 400", async () => {
    let n = 0;
    const fn = vi.fn(async () => {
      n++;
      throw new PaxValidationError({ code: "MISSING_FIELD", message: "need id", httpStatus: 400 });
    });
    await expect(runWithRetry(fn, { maxAttempts: 5 })).rejects.toThrow(PaxValidationError);
    expect(n).toBe(1);
  });

  it("no retry on READ_ONLY_MODE", async () => {
    let n = 0;
    const fn = vi.fn(async () => {
      n++;
      throw new PaxReadOnlyModeError({ code: "READ_ONLY_MODE", message: "paused", httpStatus: 503 });
    });
    await expect(runWithRetry(fn, { maxAttempts: 5 })).rejects.toThrow(PaxReadOnlyModeError);
    expect(n).toBe(1);
  });

  it("rate limit respects retryAfter", async () => {
    let n = 0;
    const fn = vi.fn(async () => {
      n++;
      if (n < 2) throw new PaxRateLimitError({
        code: "RATE_LIMITED", message: "slow", httpStatus: 429, retryAfter: 0.01,
      });
      return "ok";
    });
    const result = await runWithRetry(fn, { maxAttempts: 5 });
    expect(result).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("gives up after maxAttempts", async () => {
    let n = 0;
    const fn = vi.fn(async () => {
      n++;
      throw new PaxServerError({ code: "INTERNAL_ERROR", message: "down", httpStatus: 500 });
    });
    // Speed up test: use maxAttempts=2 (skip long backoffs)
    await expect(runWithRetry(fn, { maxAttempts: 2 })).rejects.toThrow(PaxServerError);
    expect(n).toBe(2);
  }, 30_000);
});
