// 3.5.0: webhook signature verification, device connect, traders, data exports, builder fee,
// price alerts, leaderboard, on_behalf_of / subaccount_slot on orders, client.request().
import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import {
  PaxClient, constructWebhookEvent, parseWebhookSignatureHeader, verifyWebhookSignature, PaxWebhookSignatureError,
} from "../src/index.js";

const sign = (secret: string, t: number, body: string) => createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");

describe("verifyWebhookSignature", () => {
  const body = JSON.stringify({ event_id: "evt_1", event_type: "deposit.credited", is_test_event: false, created_at_ms: 1, data: { amount_usdt: "10" } });
  const t = 1796650000000;
  it("accepts the matching secret", async () => {
    expect(await verifyWebhookSignature(body, `t=${t},v1=${sign("whsec_a", t, body)}`, "whsec_a", { nowMs: t + 1000 })).toBe(true);
  });
  it("accepts either secret during rotation", async () => {
    const h = `t=${t},v1=${sign("whsec_new", t, body)},v1=${sign("whsec_old", t, body)}`;
    expect(await verifyWebhookSignature(body, h, ["whsec_old"], { nowMs: t })).toBe(true);
    expect(await verifyWebhookSignature(body, h, ["whsec_new"], { nowMs: t })).toBe(true);
  });
  it("accepts bytes", async () => {
    expect(await verifyWebhookSignature(new TextEncoder().encode(body), `t=${t},v1=${sign("s", t, body)}`, "s", { nowMs: t })).toBe(true);
  });
  it("rejects a wrong secret, an altered body, a stale timestamp, a malformed header", async () => {
    const h = `t=${t},v1=${sign("s", t, body)}`;
    expect(await verifyWebhookSignature(body, h, "other", { nowMs: t })).toBe(false);
    expect(await verifyWebhookSignature(body + " ", h, "s", { nowMs: t })).toBe(false);
    expect(await verifyWebhookSignature(body, h, "s", { nowMs: t + 5 * 60 * 1000 + 1 })).toBe(false);
    expect(await verifyWebhookSignature(body, "garbage", "s", { nowMs: t })).toBe(false);
    expect(await verifyWebhookSignature(body, null, "s", { nowMs: t })).toBe(false);
    expect(await verifyWebhookSignature(body, h, [], { nowMs: t })).toBe(false);
  });
  it("parses the header", () => {
    expect(parseWebhookSignatureHeader(`t=5,v1=${"a".repeat(64)},v1=bad`)).toEqual({ t: 5, v1: ["a".repeat(64)] });
    expect(parseWebhookSignatureHeader("v1=" + "a".repeat(64))).toBeNull();
  });
  it("constructWebhookEvent parses or throws", async () => {
    const ev = await constructWebhookEvent(body, `t=${t},v1=${sign("s", t, body)}`, "s", { nowMs: t });
    expect(ev.event_type).toBe("deposit.credited");
    await expect(constructWebhookEvent(body, `t=${t},v1=${sign("x", t, body)}`, "s", { nowMs: t })).rejects.toBeInstanceOf(PaxWebhookSignatureError);
  });
});

type Call = { method: string; url: string; body: unknown };
function mockClient(answer: (c: Call) => { status?: number; json: unknown }) {
  const calls: Call[] = [];
  const fetch = (async (url: string, init: RequestInit = {}) => {
    const c = { method: String(init.method || "GET"), url: String(url), body: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    const a = answer(c);
    return new Response(JSON.stringify(a.json), { status: a.status ?? 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof globalThis.fetch;
  const pax = new PaxClient({ apiKey: "sk_live_" + "0".repeat(8) + "_" + "0".repeat(56), fetch, maxRetries: 1 } as any);
  return { pax, calls };
}

describe("resources", () => {
  it("send the documented paths and bodies", async () => {
    const { pax, calls } = mockClient(() => ({ json: { ok: true, data: {} } }));
    await pax.traders.retrieve("Trader-A1 B");
    await pax.traders.trades("Trader-A1", { limit: 5 });
    await pax.builderFee.schedule({ takerBps: 20, makerBps: 5 });
    await pax.builderFee.cancelPending();
    await pax.builderFee.approve({ builderId: "bld_abc123", maxTakerBps: 20, maxMakerBps: 5 });
    await pax.priceAlerts.create({ marketId: "m1", condition: "above", price: 0.65, outcome: "no" });
    await pax.priceAlerts.cancel("pa_abcdefgh");
    await pax.webhooks.test("wh_abcdef", { eventType: "market.created" });
    await pax.connect.startDevice({ clientId: "app_x", scope: ["trade", "read_positions"] });
    await pax.webhooks.create({ appId: "app_x", url: "https://e.com/h", events: ["deposit.credited"] });
    await pax.orders.place({ marketId: "m1", side: "yes", price: "0.5", size: "2", onBehalfOf: "pxu_1", subaccountSlot: 3 });
    await pax.orders.cancelFor("ord_123", { onBehalfOf: "pxu_1" });
    await pax.request("GET", "/v1/markets/movers", { query: { window: "24h" } });
    const p = (i: number) => new URL(calls[i].url).pathname + new URL(calls[i].url).search;
    expect(p(0)).toBe("/v1/traders/Trader-A1%20B");
    expect(p(1)).toBe("/v1/traders/Trader-A1/trades?limit=5");
    expect([calls[2].method, p(2), calls[2].body]).toEqual(["PUT", "/v1/builders/me/fee", { taker_bps: 20, maker_bps: 5 }]);
    expect([calls[3].method, p(3)]).toEqual(["DELETE", "/v1/builders/me/fee/pending"]);
    expect(calls[4].body).toEqual({ builder_id: "bld_abc123", max_taker_bps: 20, max_maker_bps: 5 });
    expect(calls[5].body).toEqual({ market_id: "m1", condition: "above", price: "0.65", outcome: "no" });
    expect([calls[6].method, p(6)]).toEqual(["DELETE", "/v1/price-alerts/pa_abcdefgh"]);
    expect(calls[7].body).toEqual({ event_type: "market.created" });
    expect(calls[8].body).toEqual({ client_id: "app_x", scope: "trade read_positions" });
    expect(calls[9].body).toEqual({ app_id: "app_x", url: "https://e.com/h", events: ["deposit.credited"] });
    expect(calls[10].body).toMatchObject({ on_behalf_of: "pxu_1", subaccount_slot: 3, market_id: "m1" });
    expect([calls[11].method, p(11)]).toEqual(["DELETE", "/v1/orders/ord_123?on_behalf_of=pxu_1"]);
    expect(p(12)).toBe("/v1/markets/movers?window=24h");
  });

  it("waitForConnection polls until connected", async () => {
    let n = 0;
    const conn = { connection_id: "del_1", app_id: "app_x", account_ref: "pxu_9", scopes: ["trade"] };
    const { pax, calls } = mockClient(() => (++n < 3 ? { json: { ok: true, data: { status: "pending", interval: 5 } } } : { json: { ok: true, data: { status: "connected", connection: conn } } }));
    const got = await pax.connect.waitForConnection({ device_code: "pxdc_x", expires_in: 600, interval: 5 }, { intervalMs: 10 });
    expect(calls.length).toBe(3);
    expect(calls[0].body).toEqual({ device_code: "pxdc_x" });
    expect(got.account_ref).toBe("pxu_9");
  });

  it("waitForConnection throws when the user declines", async () => {
    const { pax } = mockClient(() => ({ status: 403, json: { ok: false, error: { code: "ACCESS_DENIED", message: "the user declined the connection" } } }));
    await expect(pax.connect.waitForConnection({ device_code: "pxdc_x" })).rejects.toMatchObject({ code: "ACCESS_DENIED" });
  });
  it("place sends action and order_type, and no price for a market order", async () => {
    const { pax, calls } = mockClient(() => ({ json: { ok: true, data: { order_id: "o1" } } }));
    await pax.orders.place({ marketId: "m1", side: "yes", action: "sell", orderType: "ioc", price: "0.6", size: "5" });
    await pax.orders.place({ marketId: "m1", side: "no", orderType: "market", size: "3" });
    expect(calls[0].body).toMatchObject({ action: "sell", order_type: "ioc", price: "0.6" });
    expect(calls[1].body).toMatchObject({ order_type: "market" });
    expect((calls[1].body as Record<string, unknown>).price).toBeUndefined();
    expect(() => pax.orders.place({ marketId: "m1", side: "yes", orderType: "market", price: "0.5", size: "1" })).toThrow();
    expect(() => pax.orders.place({ marketId: "m1", side: "yes", size: "1" })).toThrow();
  });
});
