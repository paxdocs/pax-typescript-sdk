// 3.4.1: created_at -> created_at_ms conversion rejects out-of-range components, matching the
// Python SDK on the shared vectors in fixtures/iso_to_ms_vectors.json.
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { AuditResource, fieldsMatchCanonical, isoToMs } from "../src/resources/audit.js";

const VECTORS: { input: string; expected_ms: number | null }[] = JSON.parse(
  readFileSync(new URL("./fixtures/iso_to_ms_vectors.json", import.meta.url), "utf8"),
).vectors;
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

describe("isoToMs shared vectors", () => {
  for (const v of VECTORS) {
    it(JSON.stringify(v.input), () => expect(isoToMs(v.input)).toBe(v.expected_ms));
  }
  it("non-strings are null", () => {
    for (const v of [null, undefined, 1796000000000, ["2026-01-01T00:00:00Z"]]) expect(isoToMs(v as any)).toBeNull();
  });
  it("agrees with Date.UTC on every in-range day of 1970-2100", () => {
    for (let t = Date.UTC(1970, 0, 1); t < Date.UTC(2101, 0, 1); t += 86400000 + 3723004) {
      expect(isoToMs(new Date(t).toISOString())).toBe(t);
    }
  });
});

function event(createdAt: string, createdAtMs: number) {
  const canonical = JSON.stringify({
    created_at: createdAt, emitter: "poc", event_id: "evt_1", event_type: "test.event",
    idempotency_key: "k1", payload: { x: 1 }, schema_version: 1, seq: 5,
  });
  const prev = "0".repeat(64);
  return {
    seq: 5, event_type: "test.event", payload: { x: 1 }, event_id: "evt_1", emitter: "poc",
    schema_version: 1, idempotency_key: "k1", created_at_ms: createdAtMs,
    prev_event_hash: prev, canonical, event_hash: sha(prev + canonical),
  };
}

// The researcher's cases: event_hash verifies, so only the created_at_ms binding decides.
describe("created_at_ms binding", () => {
  const cases: [string, number, boolean][] = [
    ["2026-13-15T00:00:00Z", 1799971200000, false],
    ["2026-00-15T00:00:00Z", 1765756800000, false],
    ["0099-06-15T12:00:00Z", -59028696000000, true],
    ["0099-06-15T12:00:00Z", 929448000000, false],
    ["2026-11-30T00:00:00Z", 1795996800000, true],
  ];
  for (const [at, ms, want] of cases) {
    it(`${at} / ${ms} -> ${want}`, () => {
      const ev = event(at, ms);
      expect(AuditResource.verifyEventHash(ev as any)).toBe(true);
      expect(fieldsMatchCanonical(ev as any, { requireAll: true } as any)).toBe(want);
    });
  }
});
