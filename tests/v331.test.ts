import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { AuditResource, fieldsMatchCanonical, parseLossless } from "../src/resources/audit.js";

const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/audit_seq_1866215.json", import.meta.url), "utf8"));
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const PREV = "0".repeat(64);
const ev = (canonical: string, fields: Record<string, unknown>) =>
  ({ prev_event_hash: PREV, canonical, event_hash: sha(PREV + canonical), ...fields }) as any;

describe("3.3.1 canonical has exactly one reading", () => {
  it("parseLossless refuses a repeated key at any depth", () => {
    expect(() => parseLossless('{"a":1,"a":2}')).toThrow(/duplicate key/);
    expect(() => parseLossless('{"p":{"fee":"1.00","fee":"9.99"}}')).toThrow(/duplicate key/);
  });
  it("a __proto__ key is data, not a prototype", () => {
    const v = parseLossless('{"__proto__":{"x":1}}') as any;
    expect(Object.getPrototypeOf(v)).toBe(Object.prototype);
    expect(Object.keys(v)).toEqual(["__proto__"]);
  });
  it("verifyEventHash and fieldsMatchCanonical reject a duplicate seq", () => {
    const e = ev('{"seq":5,"event_type":"t","payload":{},"seq":6}', { seq: 6, event_type: "t", payload: {} });
    expect(AuditResource.verifyEventHash(e)).toBe(false);
    expect(fieldsMatchCanonical(e)).toBe(false);
  });
  it("verifyChain flags a duplicate-key canonical", () => {
    const r = AuditResource.verifyChain([ev('{"seq":1,"seq":1,"event_type":"t","payload":{}}', { seq: 1 })]);
    expect(r.ok).toBe(false);
    expect(r.breaks[0]!.problem).toBe("event_hash_invalid");
  });
});

describe("3.3.1 fields match by type", () => {
  it("a top-level numeric string does not equal a number", () => {
    const c = '{"seq":6,"event_type":"t","event_id":1234,"payload":{}}';
    expect(fieldsMatchCanonical(ev(c, { seq: 6, event_type: "t", event_id: "1234", payload: {} }))).toBe(false);
    expect(fieldsMatchCanonical(ev(c, { seq: 6, event_type: "t", event_id: 1234, payload: {} }))).toBe(true);
  });
  it("a canonical string never matches a number", () => {
    const c = '{"seq":1,"event_type":"t","payload":{"amount":"10"}}';
    expect(fieldsMatchCanonical(ev(c, { seq: 1, payload: { amount: 10 } }))).toBe(false);
    expect(fieldsMatchCanonical(ev(c, { seq: 1, payload: { amount: "10" } }))).toBe(true);
  });
  it("payload numbers may be served as plain decimal strings only", () => {
    const c = '{"seq":1,"event_type":"t","payload":{"n":1234}}';
    expect(fieldsMatchCanonical(ev(c, { seq: 1, payload: { n: "1234" } }))).toBe(true);
    for (const bad of ["1.234e3", " 1234", "+1234", "1234.", ".5"]) {
      expect(fieldsMatchCanonical(ev(c, { seq: 1, payload: { n: bad } }))).toBe(false);
    }
  });
  it("booleans are not numbers and payload keys must match exactly", () => {
    const c = '{"seq":1,"event_type":"t","payload":{"f":1}}';
    expect(fieldsMatchCanonical(ev(c, { seq: 1, payload: { f: true } }))).toBe(false);
    expect(fieldsMatchCanonical(ev(c, { seq: 1, payload: { f: 1, g: 2 } }))).toBe(false);
  });
  it("seq served as a string fails verifyEventHash", () => {
    const c = '{"seq":1,"event_type":"t","payload":{}}';
    expect(AuditResource.verifyEventHash(ev(c, { seq: 1 }))).toBe(true);
    expect(AuditResource.verifyEventHash(ev(c, { seq: "1" }))).toBe(false);
  });
  it("still verifies the live fixture and today's live events", () => {
    expect(AuditResource.verifyEvent(FIXTURE.event, FIXTURE.proof).ok).toBe(true);
  });
});

describe("3.3.1 live events (2026-11-24)", () => {
  for (const s of [1921876, 1921877]) {
    it(`verifies seq ${s}`, () => {
      const fx = JSON.parse(readFileSync(new URL(`./fixtures/audit_seq_${s}.json`, import.meta.url), "utf8"));
      const r = AuditResource.verifyEvent(fx.event, fx.proof);
      expect(r.ok).toBe(true);
    });
  }
});
