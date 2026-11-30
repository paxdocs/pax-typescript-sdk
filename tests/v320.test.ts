import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { AuditResource, fieldsMatchCanonical, parseLossless } from "../src/resources/audit.js";
import { PaxClient, PaxError } from "../src/index.js";
import { PaxWSClient, requireSecureApiBase } from "../src/ws-client.js";

const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/audit_seq_1866215.json", import.meta.url), "utf8"));
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

function mkEvent(seq: number, prev: string, payload: Record<string, unknown>) {
  const canonical = JSON.stringify({ seq, event_type: "t", payload });
  // served the way GET /v1/audit/events/{seq} serves it: the bound fields next to canonical
  return { seq, event_type: "t", payload, prev_event_hash: prev, canonical, event_hash: sha(prev + canonical) };
}
function chain(n: number) {
  const out = [];
  let prev = "0".repeat(64);
  for (let i = 1; i <= n; i++) { const e = mkEvent(i, prev, { i }); out.push(e); prev = e.event_hash; }
  return out;
}

describe("3.2.0 lossless field binding", () => {
  it("parseLossless keeps digits beyond 2^53", () => {
    const v = parseLossless('{"a":9007199254740993}') as any;
    expect(v.a.text).toBe("9007199254740993");
  });
  it("rejects an integer that differs only past 2^53", () => {
    const canonical = '{"seq":1,"event_type":"t","payload":{"amt":9007199254740993}}';
    expect(fieldsMatchCanonical({ seq: 1, event_type: "t", payload: { amt: 9007199254740992 }, canonical } as any)).toBe(false);
    expect(fieldsMatchCanonical({ seq: 1, event_type: "t", payload: { amt: "9007199254740993" }, canonical } as any)).toBe(true);
  });
  it("rejects a decimal that differs past double precision", () => {
    const canonical = '{"seq":1,"event_type":"t","payload":{"px":1716.73388210524519}}';
    expect(fieldsMatchCanonical({ seq: 1, event_type: "t", payload: { px: "1716.73388210524510" }, canonical } as any)).toBe(false);
    expect(fieldsMatchCanonical({ seq: 1, event_type: "t", payload: { px: "1716.73388210524519" }, canonical } as any)).toBe(true);
  });
  it("still verifies the live fixture", () => {
    expect(AuditResource.verifyEvent(FIXTURE.event, FIXTURE.proof).ok).toBe(true);
  });
});

describe("3.2.0 root provenance", () => {
  it("marks a proof-supplied root as not independent", () => {
    const r = AuditResource.verifyEvent(FIXTURE.event, FIXTURE.proof);
    expect(r.rootSource).toBe("proof");
    expect(r.independent).toBe(false);
  });
  it("marks a caller-supplied root as independent", () => {
    const r = AuditResource.verifyEvent(FIXTURE.event, FIXTURE.proof, FIXTURE.proof.batch.merkle_root);
    expect(r.ok).toBe(true);
    expect(r.rootSource).toBe("provided");
    expect(r.independent).toBe(true);
  });
  it("fails against a different anchored root", () => {
    const r = AuditResource.verifyEvent(FIXTURE.event, FIXTURE.proof, "ab".repeat(32));
    expect(r.ok).toBe(false);
    expect(r.checks.merkle).toBe(false);
  });
});

describe("3.2.0 verifyChain", () => {
  it("accepts an unbroken chain in any order", () => {
    const c = chain(5);
    const r = AuditResource.verifyChain([c[3], c[0], c[4], c[2], c[1]]);
    expect(r).toMatchObject({ ok: true, count: 5, firstSeq: 1, lastSeq: 5, breaks: [] });
  });
  it("reports a deleted event as a seq gap", () => {
    const c = chain(4);
    const r = AuditResource.verifyChain([c[0], c[1], c[3]]);
    expect(r.ok).toBe(false);
    expect(r.breaks).toEqual([{ seq: 4, problem: "seq_gap" }]);
  });
  it("reports a re-chained substitute as prev_hash_mismatch", () => {
    const c = chain(3);
    const forged = mkEvent(2, "f".repeat(64), { i: 99 });
    const r = AuditResource.verifyChain([c[0], forged, c[2]]);
    expect(r.breaks).toContainEqual({ seq: 2, problem: "prev_hash_mismatch" });
    expect(r.breaks).toContainEqual({ seq: 3, problem: "prev_hash_mismatch" });
  });
  it("reports an edited canonical as event_hash_invalid and duplicates", () => {
    const c = chain(2);
    const edited = { ...c[1], canonical: c[1].canonical.replace('"i":2', '"i":3') };
    const r = AuditResource.verifyChain([c[0], edited, c[1]]);
    expect(r.breaks).toContainEqual({ seq: 2, problem: "event_hash_invalid" });
    expect(r.breaks).toContainEqual({ seq: 2, problem: "duplicate_seq" });
  });
  it("an empty list is not ok", () => {
    expect(AuditResource.verifyChain([]).ok).toBe(false);
  });
});

describe("3.2.0 response gate", () => {
  const mk = (status: number, body: string | null, headers: Record<string, string> = {}) =>
    vi.fn(async () => new Response(body, { status, headers: { "content-type": "application/json", ...headers } })) as unknown as typeof globalThis.fetch;
  it("refuses a 3xx instead of treating it as success", async () => {
    const fetch = mk(302, null, { location: "https://evil.example/" });
    const c = new PaxClient({ apiKey: "sk_live_dummy", maxRetries: 1, fetch });
    await expect(c.health()).rejects.toMatchObject({ code: "UNEXPECTED_REDIRECT" });
  });
  it("treats a 2xx error-only body as an error", async () => {
    const fetch = mk(200, JSON.stringify({ error: { code: "UPSTREAM_ERROR", message: "x" } }));
    const c = new PaxClient({ apiKey: "sk_live_dummy", maxRetries: 1, fetch });
    await expect(c.health()).rejects.toBeInstanceOf(PaxError);
  });
});

describe("3.2.0 WebSocket", () => {
  class FakeWS {
    static last: FakeWS | null = null;
    readyState = 0; sent: string[] = [];
    onopen: ((e: unknown) => unknown) | null = null;
    onmessage: ((e: { data: unknown }) => unknown) | null = null;
    onerror: ((e: unknown) => unknown) | null = null;
    onclose: ((e: unknown) => unknown) | null = null;
    constructor(public url: string) { FakeWS.last = this; setTimeout(() => { this.readyState = 1; void this.onopen?.({}); }, 0); }
    send(d: string) { this.sent.push(d); }
    close() { this.readyState = 3; this.onclose?.({}); }
  }
  it("surfaces auth_denied on onError", async () => {
    const ws = new PaxWSClient({ tokenProvider: async () => "wst_1", reconnect: false, WebSocketImpl: FakeWS as unknown as typeof globalThis.WebSocket });
    const errs: any[] = [];
    ws.onError((e: any) => errs.push(e));
    await ws.connect();
    await new Promise((r) => setTimeout(r, 10));
    FakeWS.last!.onmessage!({ data: JSON.stringify({ type: "auth_denied", code: "TOKEN_EXPIRED" }) });
    expect(errs.map((e) => e.code)).toContain("WS_AUTH_DENIED");
    ws.close();
  });
  it("requireSecureApiBase refuses cleartext and embedded credentials", () => {
    expect(() => requireSecureApiBase("http://api.example.com/v1")).toThrow();
    expect(() => requireSecureApiBase("https://u:p@api.example.com/v1")).toThrow();
    expect(() => requireSecureApiBase("http://127.0.0.1:8787/v1")).not.toThrow();
    expect(() => requireSecureApiBase("https://api.predictasiax.com/v1")).not.toThrow();
  });
});
