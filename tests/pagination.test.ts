import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PaxClient } from "../src/index.js";

/**
 * Simulates a paginated endpoint: 3 pages of 2 markets each.
 * Fetch mock branches on the `cursor` query param.
 */
function paginatedFetch(): typeof globalThis.fetch {
  const pages: Record<string, { data: unknown[]; next_cursor: string | null; has_more: boolean }> = {
    "": { data: [{ id: "m1" }, { id: "m2" }], next_cursor: "c1", has_more: true },
    c1: { data: [{ id: "m3" }, { id: "m4" }], next_cursor: "c2", has_more: true },
    c2: { data: [{ id: "m5" }, { id: "m6" }], next_cursor: null, has_more: false },
  };
  return vi.fn(async (url: string) => {
    const u = new URL(url);
    const cursor = u.searchParams.get("cursor") ?? "";
    const page = pages[cursor];
    if (!page) throw new Error(`no fixture for cursor=${cursor}`);
    // Origin shape: { data: { markets, page: { next_cursor } } }
    const body = { ok: true, data: { markets: page.data, page: { next_cursor: page.next_cursor, limit: 2 } } };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof globalThis.fetch;
}

describe("CursorPage — pagination", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("single page: .data + .hasNextPage()", async () => {
    const fetch = paginatedFetch();
    const c = new PaxClient({ apiKey: "sk_test_x", env: "sandbox", maxRetries: 1, fetch });
    const page = await c.markets.list({ limit: 2 });
    expect(page.data).toHaveLength(2);
    expect((page.data[0] as any).id).toBe("m1");
    expect(page.hasNextPage()).toBe(true);
    expect(page.nextCursor).toBe("c1");
  });

  it("manual pagination via .getNextPage()", async () => {
    const fetch = paginatedFetch();
    const c = new PaxClient({ apiKey: "sk_test_x", env: "sandbox", maxRetries: 1, fetch });
    let page = await c.markets.list({ limit: 2 });
    const ids: string[] = [];
    while (true) {
      for (const m of page.data) ids.push((m as any).id);
      if (!page.hasNextPage()) break;
      page = await page.getNextPage();
    }
    expect(ids).toEqual(["m1", "m2", "m3", "m4", "m5", "m6"]);
  });

  it("async iterator (for await): walks all pages", async () => {
    const fetch = paginatedFetch();
    const c = new PaxClient({ apiKey: "sk_test_x", env: "sandbox", maxRetries: 1, fetch });
    const ids: string[] = [];
    for await (const m of c.markets.list({ limit: 2 })) {
      ids.push((m as any).id);
    }
    expect(ids).toEqual(["m1", "m2", "m3", "m4", "m5", "m6"]);
    expect((fetch as any).mock.calls.length).toBe(3);
  });

  it(".collect() flattens all pages, respects limit cap", async () => {
    const fetch = paginatedFetch();
    const c = new PaxClient({ apiKey: "sk_test_x", env: "sandbox", maxRetries: 1, fetch });
    const first = await c.markets.list({ limit: 2 });
    const all = await first.collect({ limit: 5 });
    expect(all.map((m: any) => m.id)).toEqual(["m1", "m2", "m3", "m4", "m5"]);
  });

  it("passes cursor through to server", async () => {
    const fetch = paginatedFetch();
    const c = new PaxClient({ apiKey: "sk_test_x", env: "sandbox", maxRetries: 1, fetch });
    const page = await c.markets.list({ limit: 2 });
    await page.getNextPage();
    const secondCallUrl = String((fetch as any).mock.calls[1][0]);
    expect(secondCallUrl).toContain("cursor=c1");
    expect(secondCallUrl).toContain("limit=2");
  });
});
