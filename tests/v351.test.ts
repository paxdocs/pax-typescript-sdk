// 3.5.1: trader trades by cursor and filters, traders.iterTrades, traders.positions.
import { describe, expect, it } from "vitest";
import { PaxClient } from "../src/index.js";

type Call = { method: string; url: string };
function mockClient(answer: (c: Call, i: number) => unknown) {
  const calls: Call[] = [];
  const fetch = (async (url: string, init: RequestInit = {}) => {
    const c = { method: String(init.method || "GET"), url: String(url) };
    calls.push(c);
    return new Response(JSON.stringify(answer(c, calls.length - 1)), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof globalThis.fetch;
  return { pax: new PaxClient({ fetch, maxRetries: 1 } as any), calls };
}
const q = (c: Call) => Object.fromEntries(new URL(c.url).searchParams);

describe("traders", () => {
  it("trades sends cursor and filters; positions its own path", async () => {
    const { pax, calls } = mockClient(() => ({ ok: true, data: {} }));
    await pax.traders.trades("Trader-A1", {
      limit: 50, cursor: "1733650000123456_abc", market_id: "m1", side: "no", role: "maker", since_ms: 1, until_ms: 2, min_notional: 25,
    });
    await pax.traders.positions("Trader-A1", { limit: 3, offset: 6, sort: "pnl" });
    expect(q(calls[0])).toEqual({ limit: "50", cursor: "1733650000123456_abc", market_id: "m1", side: "no", role: "maker", since_ms: "1", until_ms: "2", min_notional: "25" });
    expect(new URL(calls[1].url).pathname).toBe("/v1/traders/Trader-A1/positions");
    expect(q(calls[1])).toEqual({ limit: "3", offset: "6", sort: "pnl" });
  });
  it("iterTrades follows next_cursor to the end", async () => {
    const pages = [
      { ok: true, data: { trades: [{ trade_id: "a" }, { trade_id: "b" }], next_cursor: "c1" } },
      { ok: true, data: { trades: [{ trade_id: "c" }], next_cursor: null } },
    ];
    const { pax, calls } = mockClient((_c, i) => pages[i]);
    const got: string[] = [];
    for await (const t of pax.traders.iterTrades("T", { side: "yes", pageSize: 2 })) got.push(String(t.trade_id));
    expect(got).toEqual(["a", "b", "c"]);
    expect(q(calls[0])).toEqual({ side: "yes", limit: "2" });
    expect(q(calls[1])).toEqual({ side: "yes", limit: "2", cursor: "c1" });
  });
});
