import { describe, expect, it, vi } from "vitest";
import { PaxWSClient } from "../src/ws-client.js";

class FakeWS {
  static instances: FakeWS[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: ((ev: unknown) => unknown) | null = null;
  onmessage: ((ev: { data: unknown }) => unknown) | null = null;
  onerror: ((ev: unknown) => unknown) | null = null;
  onclose: ((ev: unknown) => unknown) | null = null;
  constructor(public url: string) {
    FakeWS.instances.push(this);
    setTimeout(() => { this.readyState = 1; void this.onopen?.({}); }, 0);
  }
  send(d: string): void { this.sent.push(d); }
  close(): void { this.readyState = 3; this.onclose?.({}); }
}

const flush = () => new Promise((r) => setTimeout(r, 10));

describe("PaxWSClient sign-in", () => {
  it("fetches a fresh token for every connect and sends AUTH before SUBSCRIBE", async () => {
    FakeWS.instances = [];
    let n = 0;
    const tokenProvider = vi.fn(async () => `wst_${++n}`);
    const ws = new PaxWSClient({
      tokenProvider, reconnect: false, subscribeOnConnect: ["account"],
      WebSocketImpl: FakeWS as unknown as typeof globalThis.WebSocket,
    });
    await ws.connect();
    await flush();
    const frames = FakeWS.instances[0].sent.map((s) => JSON.parse(s));
    expect(frames[0]).toEqual({ method: "AUTH", token: "wst_1" });
    expect(frames[1]).toEqual({ method: "SUBSCRIBE", params: ["account"] });
    ws.close();
    await ws.connect();
    await flush();
    expect(JSON.parse(FakeWS.instances[1].sent[0])).toEqual({ method: "AUTH", token: "wst_2" });
    expect(tokenProvider).toHaveBeenCalledTimes(2);
    ws.close();
  });

  it("never sends the API key on the socket", async () => {
    FakeWS.instances = [];
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { token: "wst_abc" } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const ws = new PaxWSClient({
      apiKey: "sk_live_secret", reconnect: false,
      WebSocketImpl: FakeWS as unknown as typeof globalThis.WebSocket,
    });
    await ws.connect();
    await flush();
    const sent = FakeWS.instances[0].sent.join("\n");
    expect(sent).not.toContain("sk_live_secret");
    expect(JSON.parse(FakeWS.instances[0].sent[0])).toEqual({ method: "AUTH", token: "wst_abc" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.predictasiax.com/v1/ws/token");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk_live_secret");
    ws.close();
    vi.unstubAllGlobals();
  });
});
