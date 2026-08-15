import { describe, expect, it } from "vitest";
import {
  PaxAuthError,
  PaxError,
  PaxNotFoundError,
  PaxRateLimitError,
  PaxReadOnlyModeError,
  PaxSandboxOnlyError,
  PaxValidationError,
  PaxWrongEnvKeyError,
  buildError,
} from "../src/errors.js";

describe("errors — mapping", () => {
  it("WRONG_ENV_KEY → PaxWrongEnvKeyError (subclass of PaxAuthError)", () => {
    const exc = buildError(401, {
      ok: false,
      error: { code: "WRONG_ENV_KEY", message: "wrong env" },
      meta: { request_id: "req_abc" },
    });
    expect(exc).toBeInstanceOf(PaxWrongEnvKeyError);
    expect(exc).toBeInstanceOf(PaxAuthError);
    expect(exc.code).toBe("WRONG_ENV_KEY");
    expect(exc.requestId).toBe("req_abc");
    expect(exc.httpStatus).toBe(401);
  });

  it("SANDBOX_ONLY → PaxSandboxOnlyError (subclass of PaxNotFoundError)", () => {
    const exc = buildError(404, {
      ok: false,
      error: { code: "SANDBOX_ONLY", message: "sandbox only" },
      meta: { request_id: "req_xyz" },
    });
    expect(exc).toBeInstanceOf(PaxSandboxOnlyError);
    expect(exc).toBeInstanceOf(PaxNotFoundError);
  });

  it("READ_ONLY_MODE → PaxReadOnlyModeError", () => {
    const exc = buildError(503, {
      ok: false,
      error: { code: "READ_ONLY_MODE", message: "paused" },
    });
    expect(exc).toBeInstanceOf(PaxReadOnlyModeError);
  });

  it("400 with generic code → PaxValidationError", () => {
    const exc = buildError(400, {
      ok: false,
      error: {
        code: "MISSING_FIELD",
        message: "template_id required",
        details: { field: "template_id" },
      },
    });
    expect(exc).toBeInstanceOf(PaxValidationError);
    expect(exc.details.field).toBe("template_id");
  });

  it("429 preserves retryAfter", () => {
    const exc = buildError(429, {
      ok: false,
      error: { code: "RATE_LIMITED", message: "slow down" },
    }, 13);
    expect(exc).toBeInstanceOf(PaxRateLimitError);
    expect((exc as PaxRateLimitError).retryAfter).toBe(13);
  });

  it("legacy string error shape handled", () => {
    const exc = buildError(401, {
      ok: false,
      error: "missing-api-key",
      meta: { request_id: "req_1" },
    });
    expect(exc).toBeInstanceOf(PaxAuthError);
    expect(exc.code).toBe("missing-api-key");
  });

  it("message includes code + request_id", () => {
    const exc = new PaxError({
      code: "MARKET_NOT_FOUND",
      message: "Market m_abc not found",
      httpStatus: 404,
      requestId: "req_123",
    });
    expect(exc.message).toContain("MARKET_NOT_FOUND");
    expect(exc.message).toContain("Market m_abc not found");
    expect(exc.message).toContain("req_123");
  });
});
