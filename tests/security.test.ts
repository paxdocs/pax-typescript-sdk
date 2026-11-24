/**
 * Security hardening — covers every defensive measure in http.ts + request-options.ts.
 *
 * If any of these fail, the SDK has regressed on a security guarantee.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PaxClient, PaxError } from "../src/index.js";
import { mergeHeaders } from "../src/request-options.js";

function mockFetch(status: number, body: unknown, extraHeaders: Record<string, string> = {}): typeof globalThis.fetch {
  return vi.fn(async () => {
    const jsonStr = JSON.stringify(body);
    return new Response(jsonStr, {
      status,
      headers: { "content-type": "application/json", ...extraHeaders },
    });
  }) as unknown as typeof globalThis.fetch;
}

describe("security — HTTPS enforcement", () => {
  it("rejects http:// on non-loopback host", () => {
    expect(() => new PaxClient({
      apiKey: "sk_live_x",
      baseUrl: "http://malicious.example.com/api",
      fetch: mockFetch(200, {}),
    })).toThrow(/https:\/\//);
  });

  it("allows http:// on localhost (dev exception)", () => {
    expect(() => new PaxClient({
      apiKey: "sk_live_x",
      baseUrl: "http://localhost:8080/api",
      fetch: mockFetch(200, {}),
    })).not.toThrow();
    expect(() => new PaxClient({
      apiKey: "sk_live_x",
      baseUrl: "http://127.0.0.1:8080/api",
      fetch: mockFetch(200, {}),
    })).not.toThrow();
  });

  it("allowInsecureHttp escapes hatch honored", () => {
    expect(() => new PaxClient({
      apiKey: "sk_live_x",
      baseUrl: "http://internal.corp.local/api",
      fetch: mockFetch(200, {}),
      allowInsecureHttp: true,
    })).not.toThrow();
  });

  it("rejects unsupported protocols (ftp, file, etc.)", () => {
    expect(() => new PaxClient({
      apiKey: "sk_live_x",
      baseUrl: "ftp://predictasiax.com/api",
      fetch: mockFetch(200, {}),
    })).toThrow(/protocol/);
  });

  it("rejects malformed URL", () => {
    expect(() => new PaxClient({
      apiKey: "sk_live_x",
      baseUrl: "not a url",
      fetch: mockFetch(200, {}),
    })).toThrow(/Invalid baseUrl/);
  });
});

describe("security — CRLF header injection", () => {
  it("mergeHeaders rejects CR/LF in value", () => {
    expect(() => mergeHeaders({}, { "X-Foo": "value\r\nX-Injected: yes" })).toThrow(/CR\/LF/);
    expect(() => mergeHeaders({}, { "X-Foo": "value\n" })).toThrow(/CR\/LF/);
    expect(() => mergeHeaders({}, { "X-Foo": "value\r" })).toThrow(/CR\/LF/);
  });

  it("mergeHeaders rejects CR/LF in name", () => {
    expect(() => mergeHeaders({}, { "X-Foo\r\nX-Evil": "v" })).toThrow(/CR\/LF/);
  });

  it("propagates from client through opts.headers", async () => {
    const fetch = mockFetch(200, { ok: true, data: {} });
    const c = new PaxClient({ apiKey: "sk_live_x", env: "sandbox", fetch });
    await expect(
      c.health({ headers: { "X-Trace": "abc\r\nAuthorization: Bearer stolen" } }),
    ).rejects.toThrow(/CR\/LF/);
  });
});

describe("security — response size cap", () => {
  it("rejects large Content-Length up front", async () => {
    const fetch = vi.fn(async () => {
      return new Response("{}", {
        status: 200,
        headers: {
          "content-type": "application/json",
          "content-length": String(50 * 1024 * 1024), // 50 MB advertised
        },
      });
    }) as unknown as typeof globalThis.fetch;
    const c = new PaxClient({ apiKey: "sk_live_x", env: "sandbox", maxRetries: 1, fetch, maxResponseBytes: 1024 });
    await expect(c.health()).rejects.toThrow(PaxError);
    await expect(c.health()).rejects.toMatchObject({ code: "RESPONSE_TOO_LARGE" });
  });

  it("rejects streamed body that exceeds cap", async () => {
    // Simulate chunked body without Content-Length that grows past cap.
    const bigString = "x".repeat(2048);
    const fetch = vi.fn(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(bigString));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof globalThis.fetch;
    const c = new PaxClient({ apiKey: "sk_live_x", env: "sandbox", maxRetries: 1, fetch, maxResponseBytes: 1024 });
    await expect(c.health()).rejects.toMatchObject({ code: "RESPONSE_TOO_LARGE" });
  });
});

describe("security — auto Idempotency-Key", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("auto-generates a UUID on POST when caller omits", async () => {
    const fetch = mockFetch(200, { ok: true, data: { id: "ord_1" } });
    const c = new PaxClient({ apiKey: "sk_live_x", env: "sandbox", maxRetries: 1, fetch });
    await c.orders.place({
      marketId: "m", side: "yes", price: "0.5", size: "1",
    });
    const init = (fetch as any).mock.calls[0][1] as RequestInit;
    const key = (init.headers as any)["Idempotency-Key"];
    expect(key).toBeTruthy();
    // UUID v4 shape OR 32-hex fallback
    expect(key).toMatch(/^[0-9a-f-]{16,}$/);
  });

  it("does NOT auto-generate on GET", async () => {
    const fetch = mockFetch(200, { ok: true, data: {} });
    const c = new PaxClient({ apiKey: "sk_live_x", env: "sandbox", maxRetries: 1, fetch });
    await c.health();
    const init = (fetch as any).mock.calls[0][1] as RequestInit;
    expect((init.headers as any)["Idempotency-Key"]).toBeUndefined();
  });

  it("reuses the same key across retries", async () => {
    let attempt = 0;
    const fetch = vi.fn(async () => {
      attempt++;
      if (attempt < 3) {
        return new Response(JSON.stringify({ ok: false, error: { code: "INTERNAL_ERROR", message: "oops" } }), {
          status: 500,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: true, data: { id: "ord_1" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof globalThis.fetch;
    const c = new PaxClient({ apiKey: "sk_live_x", env: "sandbox", maxRetries: 5, fetch });
    await c.orders.place({
      marketId: "m", side: "yes", price: "0.5", size: "1",
    });
    const keys = (fetch as any).mock.calls.map((call: any[]) => (call[1].headers as any)["Idempotency-Key"]);
    expect(keys.length).toBe(3);
    expect(new Set(keys).size).toBe(1); // all identical
  });

  it("caller-provided key used verbatim", async () => {
    const fetch = mockFetch(200, { ok: true, data: {} });
    const c = new PaxClient({ apiKey: "sk_live_x", env: "sandbox", maxRetries: 1, fetch });
    await c.orders.place(
      { marketId: "m", side: "yes", price: "0.5", size: "1" },
      { idempotencyKey: "explicit-key-123" },
    );
    const init = (fetch as any).mock.calls[0][1] as RequestInit;
    expect((init.headers as any)["Idempotency-Key"]).toBe("explicit-key-123");
  });

  it("null opts-out of auto-generation", async () => {
    const fetch = mockFetch(200, { ok: true, data: {} });
    const c = new PaxClient({ apiKey: "sk_live_x", env: "sandbox", maxRetries: 1, fetch });
    await c.orders.place(
      { marketId: "m", side: "yes", price: "0.5", size: "1" },
      { idempotencyKey: null },
    );
    const init = (fetch as any).mock.calls[0][1] as RequestInit;
    expect((init.headers as any)["Idempotency-Key"]).toBeUndefined();
  });

  it("autoIdempotency: false disables globally", async () => {
    const fetch = mockFetch(200, { ok: true, data: {} });
    const c = new PaxClient({ apiKey: "sk_live_x", env: "sandbox", maxRetries: 1, fetch, autoIdempotency: false });
    await c.orders.place({
      marketId: "m", side: "yes", price: "0.5", size: "1",
    });
    const init = (fetch as any).mock.calls[0][1] as RequestInit;
    expect((init.headers as any)["Idempotency-Key"]).toBeUndefined();
  });
});

describe("security — Cache-Control: no-store", () => {
  it("every request carries Cache-Control: no-store", async () => {
    const fetch = mockFetch(200, { ok: true, data: {} });
    const c = new PaxClient({ apiKey: "sk_live_x", env: "sandbox", maxRetries: 1, fetch });
    await c.health();
    const init = (fetch as any).mock.calls[0][1] as RequestInit;
    expect((init.headers as any)["Cache-Control"]).toBe("no-store");
  });

  it("callers cannot override Cache-Control", async () => {
    const fetch = mockFetch(200, { ok: true, data: {} });
    const c = new PaxClient({ apiKey: "sk_live_x", env: "sandbox", maxRetries: 1, fetch });
    await c.health({ headers: { "Cache-Control": "public, max-age=999" } });
    const init = (fetch as any).mock.calls[0][1] as RequestInit;
    expect((init.headers as any)["Cache-Control"]).toBe("no-store");
  });
});

describe("security — HMAC retries", () => {
  it("retry keeps Idempotency-Key and client_order_id but re-signs with a fresh nonce", async () => {
    let n = 0;
    const fetch = vi.fn(async () => {
      n++;
      return new Response(JSON.stringify(n === 1 ? { error: { code: "INTERNAL_ERROR" } } : { ok: true, data: {} }), {
        status: n === 1 ? 502 : 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof globalThis.fetch;
    const c = new PaxClient({ apiKey: "sk_live_x", keyId: "api_x", maxRetries: 3, fetch });
    await c.orders.place({ marketId: "m", side: "no", price: "0.3", size: "1" });
    const [a, b] = (fetch as any).mock.calls.map((x: any) => x[1] as RequestInit);
    expect((a.headers as any)["Idempotency-Key"]).toBe((b.headers as any)["Idempotency-Key"]);
    expect(JSON.parse(a.body as string).client_order_id).toBe(JSON.parse(b.body as string).client_order_id);
    expect((a.headers as any)["PAX-NONCE"]).not.toBe((b.headers as any)["PAX-NONCE"]);
  });
});

describe("security — clock skew", () => {
  it("clockOffsetMs affects HMAC PAX-TIMESTAMP (seconds)", async () => {
    const fetch = mockFetch(200, { ok: true, data: {} });
    const before = Math.floor(Date.now() / 1000);
    const c = new PaxClient({
      apiKey: "sk_live_x",
      keyId: "api_x",
      maxRetries: 1,
      fetch,
      clockOffsetMs: 60_000, // 60 s ahead
    });
    await c.health();
    const init = (fetch as any).mock.calls[0][1] as RequestInit;
    const ts = Number((init.headers as any)["PAX-TIMESTAMP"]);
    expect(ts).toBeGreaterThanOrEqual(before + 59);
    expect(ts).toBeLessThanOrEqual(before + 65);
  });
});

describe("security — redirect + protected headers", () => {
  it("sends redirect: manual to fetch (no downgrade to plaintext follows)", async () => {
    const fetch = mockFetch(200, { ok: true, data: {} });
    const c = new PaxClient({ apiKey: "sk_live_x", env: "sandbox", maxRetries: 1, fetch });
    await c.health();
    const init = (fetch as any).mock.calls[0][1] as RequestInit;
    expect(init.redirect).toBe("manual");
  });

  it("Authorization / PAX-* headers cannot be overridden by callers", async () => {
    const fetch = mockFetch(200, { ok: true, data: {} });
    const c = new PaxClient({ bearerToken: "real-token", env: "sandbox", fetch, maxRetries: 1 });
    await c.health({
      headers: {
        Authorization: "Bearer hijacked",
        "PAX-SIGNATURE": "fake",
        "PAX-ADDRESS": "api_spoof",
      },
    });
    const init = (fetch as any).mock.calls[0][1] as RequestInit;
    const h = init.headers as any;
    expect(h.Authorization).toBe("Bearer real-token");
    expect(h["PAX-SIGNATURE"]).toBeUndefined();
    expect(h["PAX-ADDRESS"]).toBeUndefined();
  });

  it("Idempotency-Key from opts.headers cannot spoof the SDK-managed one", async () => {
    const fetch = mockFetch(200, { ok: true, data: {} });
    const c = new PaxClient({ apiKey: "sk_live_x", env: "sandbox", maxRetries: 1, fetch });
    await c.orders.place(
      { marketId: "m", side: "yes", price: "0.5", size: "1" },
      { idempotencyKey: "real-key", headers: { "Idempotency-Key": "spoofed" } },
    );
    const init = (fetch as any).mock.calls[0][1] as RequestInit;
    expect((init.headers as any)["Idempotency-Key"]).toBe("real-key");
  });
});

describe("3.0.1 transport + attribution", () => {
  it("WS client rejects plaintext ws:// for remote hosts", async () => {
    const { PaxWSClient } = await import("../src/ws-client.js");
    expect(() => new PaxWSClient({ url: "ws://predictasiax.com/ws" })).toThrow(/wss/);
    expect(() => new PaxWSClient({ url: "ws://localhost:9000/ws" })).not.toThrow();
  });
  it("attachRef: URL ref does not overwrite a stored ref", async () => {
    const { attachRef, clearRef } = await import("../src/attach-ref.js");
    clearRef();
    const first = attachRef({ storage: "memory", url: "https://x.test/?ref=BLD_first" });
    expect(first.ref).toBe("BLD_first");
    const second = attachRef({ storage: "memory", url: "https://x.test/?ref=BLD_attacker" });
    expect(second.ref).toBe("BLD_first");
    expect(second.persisted).toBe(false);
    const explicit = attachRef({ storage: "memory", ref: "BLD_explicit" });
    expect(explicit.ref).toBe("BLD_explicit");
    clearRef();
  });
});

describe("3.3.0 attachRef deprecation + version", () => {
  it("attachRef no longer sends X-Builder-Ref and warns once", async () => {
    const { attachRef, clearRef } = await import("../src/attach-ref.js");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    clearRef();
    const a = attachRef({ storage: "memory", url: "https://x.test/?ref=BLD_one" });
    expect(a.ref).toBe("BLD_one");
    expect(a.headers).toEqual({});
    const b = attachRef({ storage: "memory" });
    expect(b.headers).toEqual({});
    expect(warn.mock.calls.filter(c => String(c[0]).includes("attachRef() is deprecated")).length).toBeLessThanOrEqual(1);
    warn.mockRestore();
    clearRef();
  });
  it("VERSION matches package.json", async () => {
    const { VERSION } = await import("../src/index.js");
    const fs = await import("node:fs");
    const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    expect(VERSION).toBe(pkg.version);
  });
});
