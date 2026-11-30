import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { AuditResource, fieldsMatchCanonical } from "../src/resources/audit.js";

// Real data: GET /v1/audit/events/1953664 and /v1/audit/proof/1953664.
const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/audit_seq_1953664.json", import.meta.url), "utf8"));
const pair = () => ({ ev: structuredClone(FIXTURE.event), proof: structuredClone(FIXTURE.proof) });
const anchored = (proof: any, extra: Record<string, unknown> = {}) => ({
  merkle_root: proof.batch.merkle_root, first_seq: proof.batch.first_seq, last_seq: proof.batch.last_seq, ...extra,
});
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const V = AuditResource.verifyEvent as (ev: any, proof: any, root?: any) => ReturnType<typeof AuditResource.verifyEvent>;

describe("3.3.4 a passed root is used, or the check fails", () => {
  it("real event passes with and without a root", () => {
    const { ev, proof } = pair();
    let r = V(ev, proof);
    expect(r.ok).toBe(true);
    expect(r.rootSource).toBe("proof");
    expect(r.independent).toBe(false);
    r = V(ev, proof, proof.batch.merkle_root);
    expect(r.ok && r.independent).toBe(true);
    r = V(ev, proof, anchored(proof, { batch_num: proof.batch.batch_num }));
    expect(r.ok && r.independent).toBe(true);
    expect(r.checks.batch_matches_anchor).toBe(true);
  });

  it.each([
    ["anchored batch without merkle_root", "no-merkle-root"],
    ["anchored merkle_root empty", "empty-anchored"],
    ["number", 12345],
    ["batch_num as root", 73377],
    ["empty string", ""],
    ["short hex", "ab".repeat(31)],
    ["non-hex", "zz".repeat(32)],
    ["array", ["ab".repeat(32)]],
    ["boolean", true],
    ["zero", 0],
    ["empty object", {}],
  ])("%s fails and is not independent", (_name, bad) => {
    const { ev, proof } = pair();
    const root =
      bad === "no-merkle-root" ? { first_seq: proof.batch.first_seq, last_seq: proof.batch.last_seq }
      : bad === "empty-anchored" ? anchored(proof, { merkle_root: "" })
      : bad;
    const r = V(ev, proof, root);
    expect(r.ok).toBe(false);
    expect(r.independent).toBe(false);
    expect(r.rootSource).toBe("provided");
    expect(r.reason).toMatch(/root/);
  });

  it("a wrong but well-formed root is still checked", () => {
    const { ev, proof } = pair();
    const r = V(ev, proof, "0".repeat(64));
    expect(r.ok).toBe(false);
    expect(r.checks.merkle).toBe(false);
    expect(r.independent).toBe(true);
  });
});

describe("3.3.4 malformed input never throws", () => {
  const deep = (depth: number) => {
    const canonical = '{"seq": 1, "payload": ' + "[".repeat(depth) + "]".repeat(depth) + "}";
    const prev = "0".repeat(64);
    return { seq: 1, prev_event_hash: prev, canonical, event_hash: sha(prev + canonical) };
  };

  it.each([65, 10000, 200000])("canonical nested %i deep is false", (depth) => {
    const e = deep(depth);
    expect(AuditResource.verifyEventHash(e)).toBe(false);
    expect(fieldsMatchCanonical(e as any)).toBe(false);
    expect(AuditResource.verifyChain([e]).ok).toBe(false);
  });

  it("brackets inside strings do not count as nesting", () => {
    const s = "[".repeat(500);
    const canonical = JSON.stringify({ seq: 1, event_type: "t", payload: { s } });
    const prev = "0".repeat(64);
    const e = { seq: 1, event_type: "t", payload: { s }, prev_event_hash: prev, canonical, event_hash: sha(prev + canonical) };
    expect(AuditResource.verifyEventHash(e)).toBe(true);
    expect(fieldsMatchCanonical(e as any)).toBe(true);
  });

  it.each<[string, (ev: any, p: any) => void]>([
    ["batch string", (_e, p) => { p.batch = "evil"; }],
    ["batch array", (_e, p) => { p.batch = ["x"]; }],
    ["batch number", (_e, p) => { p.batch = 7; }],
    ["merkle_proof number", (_e, p) => { p.merkle_proof = 123; }],
    ["merkle_proof string", (_e, p) => { p.merkle_proof = "ab".repeat(32); }],
    ["merkle_proof object", (_e, p) => { p.merkle_proof = { a: 1 }; }],
    ["merkle_proof bad items", (_e, p) => { p.merkle_proof = [null, 1]; }],
    ["proof seq object", (_e, p) => { p.seq = { x: 1 }; }],
    ["expected_proof_length string", (_e, p) => { p.expected_proof_length = "3"; }],
    ["canonical number", (e) => { e.canonical = 5; }],
    ["event seq array", (e) => { e.seq = [1]; }],
  ])("%s is ok:false", (_name, mutate) => {
    const { ev, proof } = pair();
    mutate(ev, proof);
    expect(V(ev, proof).ok).toBe(false);
  });

  it.each([[null, null], ["x", {}], [{}, "x"], [[], []], [5, 5]])("non-object event/proof is ok:false", (e, p) => {
    const r = V(e, p);
    expect(r.ok).toBe(false);
    expect(typeof r.reason).toBe("string");
  });

  it.each([null, 5, "abc", [1], { canonical: [] }])("hash and field helpers answer false for %j", (arg) => {
    expect(AuditResource.verifyEventHash(arg as any)).toBe(false);
    expect(fieldsMatchCanonical(arg as any)).toBe(false);
  });

  it.each([null, 5, "abc", { seq: 1 }, [null], [{ seq: "1" }], [{ seq: 1.5 }], [5]])("verifyChain(%j) is ok:false", (events) => {
    expect(AuditResource.verifyChain(events as any).ok).toBe(false);
  });
});

describe("3.3.4 proof metadata: bound where it can be, reported where it cannot", () => {
  it("untouched proof reports the unauthenticated proof fields", () => {
    const { ev, proof } = pair();
    const r = V(ev, proof);
    expect(r.ok).toBe(true);
    expect(r.checks.leaf_count_agrees).toBe(true);
    expect(r.unauthenticatedProofFields).toEqual([
      "verify_algo", "verify_snippet",
      "batch.anchored_at_ms", "batch.anchor_target", "batch.anchor_ref", "batch.anchor_public_url",
      "batch.batch_num",
    ]);
  });

  it.each([999, 2, 4, "3", true])("leaf_count %j must match the bounds", (bad) => {
    const { ev, proof } = pair();
    proof.leaf_count = bad;
    const r = V(ev, proof);
    expect(r.ok).toBe(false);
    expect(r.checks.leaf_count_agrees).toBe(false);
  });

  it("absent leaf_count is not a failure", () => {
    const { ev, proof } = pair();
    delete proof.leaf_count;
    expect(V(ev, proof).ok).toBe(true);
  });

  it("a tampered batch_num without an anchor is reported", () => {
    const { ev, proof } = pair();
    proof.batch.batch_num = 1;
    const r = V(ev, proof);
    expect(r.ok).toBe(true);
    expect(r.unauthenticatedProofFields).toContain("batch.batch_num");
  });

  it.each(["anchored_at_ms", "anchor_target"])("tampered batch.%s is reported", (f) => {
    const { ev, proof } = pair();
    proof.batch[f] = f === "anchored_at_ms" ? 1 : "evil";
    const r = V(ev, proof);
    expect(r.ok).toBe(true);
    expect(r.unauthenticatedProofFields).toContain("batch." + f);
  });

  it("an anchored batch_num is checked", () => {
    const { ev, proof } = pair();
    const real = proof.batch.batch_num;
    let r = V(ev, proof, anchored(proof, { batch_num: 999999 }));
    expect(r.ok).toBe(false);
    expect(r.checks.batch_matches_anchor).toBe(false);
    r = V(ev, proof, anchored(proof, { batch_num: String(real) }));
    expect(r.ok).toBe(false);
    r = V(ev, proof, anchored(proof, { batch_num: real }));
    expect(r.ok).toBe(true);
    expect(r.unauthenticatedProofFields).not.toContain("batch.batch_num");
    proof.batch.batch_num = real + 1;
    r = V(ev, proof, anchored(proof, { batch_num: real }));
    expect(r.ok).toBe(false);
  });

  it("an anchored batch without batch_num leaves it reported", () => {
    const { ev, proof } = pair();
    const r = V(ev, proof, anchored(proof));
    expect(r.ok).toBe(true);
    expect(r.unauthenticatedProofFields).toContain("batch.batch_num");
  });
});

describe("3.3.4 verifyChain requires the bound fields", () => {
  it("the real event chains; with payload or created_at_ms removed it breaks", () => {
    const { ev } = pair();
    expect(AuditResource.verifyChain([ev]).ok).toBe(true);
    const noPayload = structuredClone(ev);
    delete noPayload.payload;
    const r = AuditResource.verifyChain([noPayload]);
    expect(r.ok).toBe(false);
    expect(r.breaks).toEqual([{ seq: ev.seq, problem: "fields_mismatch" }]);
    const noCreated = structuredClone(ev);
    delete noCreated.created_at_ms;
    expect(AuditResource.verifyChain([noCreated]).ok).toBe(false);
  });
});
