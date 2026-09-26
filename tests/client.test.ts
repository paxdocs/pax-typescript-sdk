import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PaxClient,
  PaxSandboxOnlyError,
  PaxValidationError,
  PaxWrongEnvKeyError,
} from "../src/index.js";

// v2 API: sandbox is a tier on production — all env aliases resolve to the same host.
const SANDBOX_BASE = "https://api.predictasiax.com/v1";
const PROD_BASE = "https://api.predictasiax.com/v1";

function mockFetch(status: number, body: unknown, extraHeaders: Record<string, string> = {}): typeof globalThis.fetch {
  return vi.fn(async () => {
    const jsonStr = JSON.stringify(body);
    return new Response(jsonStr, {
      status,
      headers: { "content-type": "application/json", ...extraHeaders },
    });
  }) as unknown as typeof globalThis.fetch;
}

describe("PaxClient — construction + auth", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("env sandbox → sandbox URL", async () => {
    const fetch = mockFetch(200, { ok: true, data: {} });
    const c = new PaxClient({ apiKey: "sk_test_dummy", env: "sandbox", maxRetries: 1, fetch });
    await c.health();
    expect(fetch).toHaveBeenCalledOnce();
    expect(String((fetch as any).mock.calls[0][0])).toContain(SANDBOX_BASE);
  });

  it("env production → prod URL", async () => {
    const fetch = mockFetch(200, { ok: true, data: {} });
    const c = new PaxClient({ apiKey: "sk_live_dummy", env: "production", maxRetries: 1, fetch });
    await c.health();
    expect(String((fetch as any).mock.calls[0][0])).toContain(PROD_BASE);
  });

  it("sends X-Api-Key header when using apiKey only", async () => {
    const fetch = mockFetch(200, { ok: true, data: {} });
    const c = new PaxClient({ apiKey: "sk_test_dummy", env: "sandbox", maxRetries: 1, fetch });
    await c.health();
    const init = (fetch as any).mock.calls[0][1] as RequestInit;
    expect((init.headers as any)["X-Api-Key"]).toBe("sk_test_dummy");
  });

  it("sends HMAC headers when secret provided", async () => {
    const fetch = mockFetch(200, { ok: true, data: {} });
    const c = new PaxClient({
      apiKey: "sk_live_ABC",
      secret: "s".repeat(64),
      passphrase: "p",
      env: "production",
      maxRetries: 1,
      fetch,
    });
    await c.health();
    const init = (fetch as any).mock.calls[0][1] as RequestInit;
    const headers = init.headers as any;
    expect(headers.POLY_ACCESS_KEY).toBe("sk_live_ABC");
    expect(headers.POLY_PASSPHRASE).toBe("p");
    expect(headers.POLY_TIMESTAMP).toBeTruthy();
    expect(headers.POLY_SIGNATURE).toBeTruthy();
  });

  it("throws when no credentials provided", () => {
    expect(() => new PaxClient({} as any)).toThrow(/apiKey or bearerToken/);
  });

  it("throws when secret without passphrase", () => {
    expect(() => new PaxClient({ apiKey: "k", secret: "s".repeat(64) } as any)).toThrow(/passphrase/);
  });
});

describe("PaxClient — errors", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("WRONG_ENV_KEY throws PaxWrongEnvKeyError", async () => {
    const fetch = mockFetch(401, {
      ok: false,
      error: { code: "WRONG_ENV_KEY", message: "wrong env" },
      meta: { request_id: "req_abc" },
    });
    const c = new PaxClient({ apiKey: "sk_test_dummy", env: "sandbox", maxRetries: 1, fetch });
    await expect(c.health()).rejects.toThrow(PaxWrongEnvKeyError);
  });

  it("SANDBOX_ONLY on tier-mismatched request throws", async () => {
    // v2: sandbox is a tier flag on the key, not a separate host. The
    // SANDBOX_ONLY error code fires when a self_serve-tier key attempts an
    // operation that requires a production tier (e.g. an over-cap trade or
    // a route that requires tier=verified or higher).
    const fetch = mockFetch(404, {
      ok: false,
      error: { code: "SANDBOX_ONLY", message: "requires higher tier" },
      meta: { request_id: "req_xyz" },
    });
    const c = new PaxClient({ apiKey: "sk_live_ABC", env: "production", maxRetries: 1, fetch });
    await expect(c.health()).rejects.toThrow(PaxSandboxOnlyError);
  });

  it("400 TEMPLATE_PARAMS_INVALID carries details", async () => {
    const fetch = mockFetch(400, {
      ok: false,
      error: {
        code: "TEMPLATE_PARAMS_INVALID",
        message: "Param asset not in allowed enum",
        details: { field: "asset", allowed: ["BTC", "ETH"], got: "DOGE" },
      },
      meta: { request_id: "req_1" },
    });
    const c = new PaxClient({ apiKey: "sk_test_dummy", env: "sandbox", maxRetries: 1, fetch });
    try {
      await c.markets.create({ templateId: "crypto_price_binary_60s", params: { asset: "DOGE" } });
      expect.fail("expected throw");
    } catch (e: any) {
      expect(e).toBeInstanceOf(PaxValidationError);
      expect(e.details.allowed).toEqual(["BTC", "ETH"]);
      expect(e.details.got).toBe("DOGE");
    }
  });
});

describe("PaxClient — request options", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("Idempotency-Key sent as HTTP header, not body", async () => {
    const fetch = mockFetch(200, { ok: true, data: { id: "ord_1" } });
    const c = new PaxClient({ apiKey: "sk_test_dummy", env: "sandbox", maxRetries: 1, fetch });
    await c.orders.place(
      { marketId: "m_1", outcomeId: "yes", side: "buy", orderType: "market", size: "10" },
      { idempotencyKey: "ord-abc-123" },
    );
    const [, init] = (fetch as any).mock.calls[0];
    expect((init.headers as any)["Idempotency-Key"]).toBe("ord-abc-123");
    const bodyObj = JSON.parse(init.body);
    expect(bodyObj.idempotency_key).toBeUndefined();
  });

  it("extra headers merged but auth headers protected", async () => {
    const fetch = mockFetch(200, { ok: true, data: {} });
    const c = new PaxClient({ apiKey: "sk_test_real", env: "sandbox", maxRetries: 1, fetch });
    await c.health({ headers: { "X-Correlation-ID": "abc", "X-Api-Key": "sk_hijacked" } });
    const init = (fetch as any).mock.calls[0][1] as RequestInit;
    expect((init.headers as any)["X-Correlation-ID"]).toBe("abc");
    expect((init.headers as any)["X-Api-Key"]).toBe("sk_test_real");
  });

  it("AbortSignal cancels in-flight requests", async () => {
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      return new Promise<Response>((_resolve, reject) => {
        init.signal!.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    }) as unknown as typeof globalThis.fetch;
    const c = new PaxClient({ apiKey: "sk_test_x", env: "sandbox", maxRetries: 1, fetch });
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(c.health({ signal: ctrl.signal })).rejects.toThrow(/aborted/i);
  });

  it("per-request timeout overrides client default", async () => {
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init.signal!.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "TimeoutError"));
        });
      });
    }) as unknown as typeof globalThis.fetch;
    const c = new PaxClient({ apiKey: "sk_test_x", env: "sandbox", maxRetries: 1, fetch });
    await expect(c.health({ timeout: 10 })).rejects.toThrow();
  });
});

describe("PaxClient — response wrapper", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it(".withResponse() returns data + raw Response + requestId", async () => {
    const fetch = mockFetch(
      200,
      { ok: true, data: { status: "ok", time_ms: 1 }, meta: { request_id: "req_9" } },
      { "x-request-id": "req_9" },
    );
    const c = new PaxClient({ apiKey: "sk_test_x", env: "sandbox", maxRetries: 1, fetch });
    const { data, response, requestId, status } = await c.health().withResponse();
    expect(data.status).toBe("ok");
    expect(response).toBeInstanceOf(Response);
    expect(requestId).toBe("req_9");
    expect(status).toBe(200);
  });

  it(".asResponse() returns Response without parsed data field", async () => {
    const fetch = mockFetch(200, { ok: true, data: { status: "ok", time_ms: 1 } });
    const c = new PaxClient({ apiKey: "sk_test_x", env: "sandbox", maxRetries: 1, fetch });
    const r = await c.health().asResponse();
    expect(r).toBeInstanceOf(Response);
    expect(r.status).toBe(200);
  });
});
