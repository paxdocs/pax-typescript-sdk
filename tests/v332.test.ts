import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { PaxClient } from "../src/index.js";
import { AuditResource, fieldsMatchCanonical } from "../src/resources/audit.js";
import { requireSecureWsUrl, requireSecureApiBase } from "../src/ws-client.js";

const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/audit_seq_1866215.json", import.meta.url), "utf8"));
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const PREV = "0".repeat(64);
const ev = (canonical: string, fields: Record<string, unknown>) =>
  ({ prev_event_hash: PREV, canonical, event_hash: sha(PREV + canonical), ...fields }) as any;
const okFetch = (async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;

describe("3.3.2 base URLs", () => {
  const mk = (baseUrl: string) => new PaxClient({ apiKey: "sk_live_x", baseUrl, fetch: okFetch });
  it("refuses credentials, a query or a fragment in baseUrl", () => {
    expect(() => mk("https://user:pw@api.predictasiax.com")).toThrow(/credentials/);
    expect(() => mk("https://api.predictasiax.com/?x=")).toThrow(/query or fragment/);
    expect(() => mk("https://api.predictasiax.com/#")).toThrow(/query or fragment/);
    expect(() => mk("https://api.predictasiax.com")).not.toThrow();
  });
  it("accepts http:// on an IPv6 loopback literal", () => {
    expect(() => mk("http://[::1]:8080")).not.toThrow();
    expect(() => mk("http://[::2]:8080")).toThrow(/https:\/\//);
  });
  it("WebSocket and token-mint URLs refuse credentials and query/fragment", () => {
    expect(() => requireSecureWsUrl("wss://u:p@ws.predictasiax.com/ws")).toThrow(/credentials/);
    expect(requireSecureWsUrl("wss://ws.predictasiax.com/ws")).toBe("wss://ws.predictasiax.com/ws");
    expect(() => requireSecureApiBase("https://api.predictasiax.com/?a")).toThrow(/query or fragment/);
  });
});

describe("3.3.2 audit getters take integers only", () => {
  const c = new PaxClient({ apiKey: "sk_live_x", fetch: okFetch });
  it("refuses a path segment that is not a non-negative integer", () => {
    for (const bad of ["1/../../v1/keys/self", 1.5, -1, 0, NaN, "7"]) {
      expect(() => c.audit.getEvent(bad as any)).toThrow(/integer/);
      expect(() => c.audit.getProof(bad as any)).toThrow(/integer/);
    }
    expect(() => c.audit.getBatch("1?x" as any)).toThrow(/integer/);
    expect(() => c.audit.getAnchor(-1)).toThrow(/integer/);
    expect(() => c.audit.getBatch(0)).not.toThrow();
  });
});

describe("3.3.2 served fields must be the ones canonical commits to", () => {
  const c = '{"seq":1,"event_type":"t","payload":{},"created_at":"2026-11-28T08:15:10.099374Z"}';
  it("binds created_at_ms to canonical created_at (truncated to ms)", () => {
    expect(fieldsMatchCanonical(ev(c, { seq: 1, created_at_ms: Date.UTC(2026, 10, 28, 8, 15, 10, 99) }))).toBe(true);
    expect(fieldsMatchCanonical(ev(c, { seq: 1, created_at_ms: Date.UTC(2026, 10, 28, 8, 15, 10, 100) }))).toBe(false);
    expect(fieldsMatchCanonical(ev('{"seq":1,"created_at":"2026-11-28T16:15:10+08:00"}', { seq: 1, created_at_ms: Date.UTC(2026, 10, 28, 8, 15, 10) }))).toBe(true);
    expect(fieldsMatchCanonical(ev('{"seq":1}', { seq: 1, created_at_ms: 1 }))).toBe(false);
  });
  it("requireAll fails when a field canonical carries is not served", () => {
    expect(fieldsMatchCanonical(ev(c, { seq: 1, payload: {} }))).toBe(true);
    expect(fieldsMatchCanonical(ev(c, { seq: 1, payload: {} }), { requireAll: true })).toBe(false);
  });
  it("the live fixture passes requireAll", () => {
    expect(fieldsMatchCanonical(FIXTURE.event, { requireAll: true })).toBe(true);
    expect(AuditResource.verifyEvent(FIXTURE.event, FIXTURE.proof).ok).toBe(true);
  });
  it("verifyChain flags a served payload that differs from canonical", () => {
    const r = AuditResource.verifyChain([ev('{"seq":1,"event_type":"t","payload":{"a":1}}', { seq: 1, payload: { a: 2 } })]);
    expect(r.ok).toBe(false);
    expect(r.breaks[0]!.problem).toBe("fields_mismatch");
  });
});

describe("3.3.2 verifyEvent against an anchored batch", () => {
  const { event, proof } = FIXTURE;
  const anchored = { merkle_root: proof.batch.merkle_root, first_seq: proof.batch.first_seq, last_seq: proof.batch.last_seq };
  it("passes with the anchored batch and fails when the API's bounds differ from it", () => {
    expect(AuditResource.verifyEvent(event, proof, anchored).ok).toBe(true);
    const r = AuditResource.verifyEvent(event, { ...proof, batch: { ...proof.batch, last_seq: proof.batch.last_seq + 1 } }, anchored);
    expect(r.ok).toBe(false);
    expect(r.checks.batch_matches_anchor).toBe(false);
  });
  it("uses the anchored bounds for the proof length and seq range", () => {
    const outside = { ...anchored, first_seq: event.seq + 1, last_seq: event.seq + 4 };
    expect(AuditResource.verifyEvent(event, proof, outside).checks.seq_in_batch).toBe(false);
    expect(AuditResource.verifyEvent(event, proof, { ...anchored, first_seq: 0 }).ok).toBe(false);
    expect(AuditResource.verifyEvent(event, proof, { ...anchored, first_seq: "1" as any }).ok).toBe(false);
  });
});
