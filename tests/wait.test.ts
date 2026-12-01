import { describe, expect, it, vi } from "vitest";
import {
  PaxClient,
  PaxWaitAbortedError,
  PaxWaitTimeoutError,
  PaxValidationError,
  normalizeOrderStatus,
} from "../src/index.js";

type Reply = { status: number; body: unknown };
function seqFetch(replies: Array<Reply | ((url: string) => Reply)>) {
  let i = 0;
  const calls: string[] = [];
  const fn = vi.fn(async (input: unknown) => {
    const url = String(input);
    calls.push(url);
    const r0 = replies[Math.min(i++, replies.length - 1)];
    const r = typeof r0 === "function" ? r0(url) : r0;
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  });
  return { fetch: fn as unknown as typeof globalThis.fetch, calls };
}
const ok = (data: unknown): Reply => ({ status: 200, body: { ok: true, data } });
const order = (id: string, status: string, filled = "0") => ({ id, market_id: "m1", status, filled_size: filled, size: "10" });
const ID = "11111111-2222-3333-4444-555555555555";
const mk = (fetch: typeof globalThis.fetch) => new PaxClient({ apiKey: "pax_live_dummy", maxRetries: 1, fetch });

describe("normalizeOrderStatus", () => {
  it("maps every spelling to one", () => {
    expect(normalizeOrderStatus("PARTIAL")).toBe("partially_filled");
    expect(normalizeOrderStatus("partially_filled")).toBe("partially_filled");
    expect(normalizeOrderStatus("canceled")).toBe("cancelled");
    expect(normalizeOrderStatus("ORDER_STATUS_FILLED")).toBe("filled");
    expect(normalizeOrderStatus(null)).toBe("");
  });
});

describe("orders.list filters", () => {
  it("sends status, market_id, from_ms, to_ms and cursor", async () => {
    const { fetch, calls } = seqFetch([ok({ orders: [], count: 0, next_cursor: null })]);
    await mk(fetch).orders.list({ status: ["open", "partially_filled"], marketId: "m1", fromMs: 1, toMs: 2, cursor: "5.x", limit: 10 });
    const u = new URL(calls[0]);
    expect(u.searchParams.get("status")).toBe("open,partially_filled");
    expect(u.searchParams.get("market_id")).toBe("m1");
    expect(u.searchParams.get("from_ms")).toBe("1");
    expect(u.searchParams.get("to_ms")).toBe("2");
    expect(u.searchParams.get("cursor")).toBe("5.x");
    expect(u.searchParams.get("limit")).toBe("10");
  });
});

describe("orders.waitForFill", () => {
  it("polls until the order is final and accepts a place() result", async () => {
    const { fetch, calls } = seqFetch([
      ok({ orders: [order(ID, "OPEN")], count: 1 }),
      ok({ orders: [order(ID, "PARTIAL", "4")], count: 1 }),
      ok({ orders: [order(ID, "FILLED", "10")], count: 1 }),
    ]);
    const r = await mk(fetch).orders.waitForFill({ order_id: ID }, { marketId: "m1", pollIntervalMs: 1, timeoutMs: 5000 });
    expect(r.status).toBe("filled");
    expect(r.filledSize).toBe("10");
    expect(calls.length).toBe(3);
    expect(new URL(calls[0]).searchParams.get("market_id")).toBe("m1");
  });

  it("until any_fill stops at the first partial fill", async () => {
    const { fetch } = seqFetch([
      ok({ orders: [order(ID, "OPEN")], count: 1 }),
      ok({ orders: [order(ID, "PARTIAL", "4")], count: 1 }),
    ]);
    const r = await mk(fetch).orders.waitForFill(ID, { until: "any_fill", pollIntervalMs: 1 });
    expect(r.status).toBe("partially_filled");
    expect(r.filledSize).toBe("4");
  });

  it("treats cancelled, expired and rejected as final", async () => {
    for (const st of ["CANCELLED", "EXPIRED", "REJECTED", "canceled"]) {
      const { fetch } = seqFetch([ok({ orders: [order(ID, st)], count: 1 })]);
      const r = await mk(fetch).orders.waitForFill(ID, { pollIntervalMs: 1 });
      expect(["cancelled", "expired", "rejected"]).toContain(r.status);
    }
  });

  it("follows next_cursor to find an older order", async () => {
    const { fetch, calls } = seqFetch([
      ok({ orders: [order("aaaaaaaa-0000-0000-0000-000000000000", "OPEN")], count: 1, next_cursor: "9.aaaaaaaa-0000-0000-0000-000000000000" }),
      ok({ orders: [order(ID, "FILLED", "10")], count: 1, next_cursor: null }),
    ]);
    const r = await mk(fetch).orders.waitForFill(ID, { pollIntervalMs: 1 });
    expect(r.status).toBe("filled");
    expect(new URL(calls[1]).searchParams.get("cursor")).toBe("9.aaaaaaaa-0000-0000-0000-000000000000");
  });

  it("keeps waiting through a 5xx and a 429", async () => {
    const { fetch } = seqFetch([
      { status: 503, body: { ok: false, error: { code: "UPSTREAM_UNAVAILABLE", message: "x" } } },
      { status: 429, body: { ok: false, error: { code: "RATE_LIMITED", message: "x" } } },
      ok({ orders: [order(ID, "FILLED", "10")], count: 1 }),
    ]);
    const r = await mk(fetch).orders.waitForFill(ID, { pollIntervalMs: 1 });
    expect(r.status).toBe("filled");
  });

  it("rides out a network error", async () => {
    let n = 0;
    const fetch = vi.fn(async () => {
      if (n++ === 0) throw new TypeError("fetch failed");
      return new Response(JSON.stringify({ ok: true, data: { orders: [order(ID, "FILLED", "10")], count: 1 } }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof globalThis.fetch;
    const r = await mk(fetch).orders.waitForFill(ID, { pollIntervalMs: 1 });
    expect(r.status).toBe("filled");
  });

  it("throws other errors at once", async () => {
    const { fetch } = seqFetch([{ status: 400, body: { ok: false, error: { code: "VALIDATION_FAILED", message: "bad" } } }]);
    await expect(mk(fetch).orders.waitForFill(ID, { pollIntervalMs: 1 })).rejects.toBeInstanceOf(PaxValidationError);
  });

  it("times out with the last order seen", async () => {
    const { fetch } = seqFetch([ok({ orders: [order(ID, "OPEN")], count: 1 })]);
    const e = await mk(fetch).orders.waitForFill(ID, { pollIntervalMs: 250, timeoutMs: 300 }).catch((x) => x);
    expect(e).toBeInstanceOf(PaxWaitTimeoutError);
    expect(e.code).toBe("WAIT_TIMEOUT");
    expect((e.last as any).id).toBe(ID);
  });

  it("stops when the signal aborts", async () => {
    const { fetch } = seqFetch([ok({ orders: [order(ID, "OPEN")], count: 1 })]);
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 30);
    const e = await mk(fetch).orders.waitForFill(ID, { pollIntervalMs: 60_000, timeoutMs: 0, signal: ac.signal }).catch((x) => x);
    expect(e).toBeInstanceOf(PaxWaitAbortedError);
  });

  it("a WS push for this order wakes the wait early; others do not; handler removed after", async () => {
    const { fetch, calls } = seqFetch([
      ok({ orders: [order(ID, "OPEN")], count: 1 }),
      ok({ orders: [order(ID, "FILLED", "10")], count: 1 }),
    ]);
    const handlers = new Map<string, Array<(e: Record<string, unknown>) => void>>();
    const ws = {
      on(t: string, h: (e: Record<string, unknown>) => void) { handlers.set(t, [...(handlers.get(t) ?? []), h]); },
      off(t: string, h: (e: Record<string, unknown>) => void) { handlers.set(t, (handlers.get(t) ?? []).filter((x) => x !== h)); },
    };
    const emit = (e: Record<string, unknown>) => (handlers.get("user_orders_update") ?? []).forEach((h) => h(e));
    const p = mk(fetch).orders.waitForFill(ID, { ws, timeoutMs: 5000 });
    await new Promise((r) => setTimeout(r, 30));
    emit({ type: "user_orders_update", payload: { orderId: "other" } });
    await new Promise((r) => setTimeout(r, 30));
    expect(calls.length).toBe(1);
    emit({ type: "user_orders_update", payload: { orderId: ID, status: "FILLED" } });
    const r = await p;
    expect(r.status).toBe("filled");
    expect(calls.length).toBe(2);
    expect(handlers.get("user_orders_update")?.length).toBe(0);
  });

  it("finds the id in every place() result shape", async () => {
    for (const placed of [{ order_id: ID }, { orderId: ID }, { order: { id: ID } }]) {
      const { fetch } = seqFetch([ok({ orders: [order(ID, "FILLED", "10")], count: 1 })]);
      expect((await mk(fetch).orders.waitForFill(placed as any, { pollIntervalMs: 1 })).status).toBe("filled");
    }
  });

  it("requires an id", async () => {
    const { fetch } = seqFetch([ok({})]);
    await expect(mk(fetch).orders.waitForFill({} as any)).rejects.toThrow(/order id/);
  });
});

describe("markets.quote", () => {
  it("buy sends amount, sell sends shares; no key needed path", async () => {
    const q = { market_id: "m1", side: "yes", action: "buy", book_routed: true, best_price: { yes: 0.5, no: 0.5 }, fill: null };
    const { fetch, calls } = seqFetch([ok(q), ok({ ...q, action: "sell" })]);
    const c = mk(fetch);
    const r = await c.markets.quote("m1", { side: "yes", amount: 25 });
    expect(r.book_routed).toBe(true);
    let u = new URL(calls[0]);
    expect(u.pathname).toBe("/v1/markets/m1/quote");
    expect(u.searchParams.get("side")).toBe("yes");
    expect(u.searchParams.get("action")).toBe("buy");
    expect(u.searchParams.get("amount")).toBe("25");
    expect(u.searchParams.get("shares")).toBeNull();
    await c.markets.quote("m1", { side: "no", action: "sell", shares: "3.5" });
    u = new URL(calls[1]);
    expect(u.searchParams.get("shares")).toBe("3.5");
    expect(u.searchParams.get("amount")).toBeNull();
  });
  it("rejects a bad request before sending it", () => {
    const { fetch } = seqFetch([ok({})]);
    const c = mk(fetch);
    expect(() => c.markets.quote("m1", { side: "maybe" as any, amount: 1 })).toThrow(/side/);
    expect(() => c.markets.quote("m1", { side: "yes" })).toThrow(/amount/);
    expect(() => c.markets.quote("m1", { side: "yes", action: "sell", amount: 1 })).toThrow(/shares/);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("markets.waitForSettlement", () => {
  it("polls until settled", async () => {
    const { fetch } = seqFetch([
      ok({ market_id: "m1", status: "open" }),
      { status: 502, body: { ok: false, error: { code: "UPSTREAM_UNAVAILABLE", message: "x" } } },
      ok({ market_id: "m1", status: "pending_resolution" }),
      ok({ market_id: "m1", status: "settled", settled_outcome: "YES", settled_outcome_index: 0, settled_at_ms: 1 }),
    ]);
    const r = await mk(fetch).markets.waitForSettlement("m1", { pollIntervalMs: 1 });
    expect(r.status).toBe("settled");
    expect(r.settled_outcome).toBe("YES");
  });
  it("times out", async () => {
    const { fetch } = seqFetch([ok({ market_id: "m1", status: "open" })]);
    const e = await mk(fetch).markets.waitForSettlement("m1", { pollIntervalMs: 1000, timeoutMs: 1100 }).catch((x) => x);
    expect(e).toBeInstanceOf(PaxWaitTimeoutError);
    expect((e.last as any).status).toBe("open");
  });
});
