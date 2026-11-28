import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { AuditResource } from "../src/resources/audit.js";

const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/audit_seq_1866215.json", import.meta.url), "utf8"));
const pair = () => ({ ev: structuredClone(FIXTURE.event), proof: structuredClone(FIXTURE.proof) });

describe("3.3.3 batch position and unauthenticated fields", () => {
  it("untouched fixture passes and names the unauthenticated fields", () => {
    const { ev, proof } = pair();
    const r = AuditResource.verifyEvent(ev, proof);
    expect(r.ok).toBe(true);
    expect(r.checks.position_in_batch).toBe(true);
    expect(r.unauthenticatedFields).toEqual(["batch_id", "hash_recipe"]);
  });

  it.each([99, -1, "0", 0.5, true])("batch_seq %s that is not the position fails", (bad) => {
    const { ev, proof } = pair();
    ev.batch_seq = bad === ev.batch_seq ? ev.batch_seq + 1 : bad;
    const r = AuditResource.verifyEvent(ev, proof);
    expect(r.ok).toBe(false);
    expect(r.checks.position_in_batch).toBe(false);
  });

  it("leaf_index that is not the position fails", () => {
    const { ev, proof } = pair();
    proof.leaf_index = proof.leaf_index + 1;
    const r = AuditResource.verifyEvent(ev, proof);
    expect(r.ok).toBe(false);
    expect(r.checks.position_in_batch).toBe(false);
  });

  it("absent batch_seq and leaf_index are not failures", () => {
    const { ev, proof } = pair();
    delete ev.batch_seq;
    delete proof.leaf_index;
    expect(AuditResource.verifyEvent(ev, proof).ok).toBe(true);
  });

  it("a tampered batch_id is reported, not authenticated", () => {
    const { ev, proof } = pair();
    ev.batch_id = "00000000-0000-0000-0000-000000000000";
    const r = AuditResource.verifyEvent(ev, proof);
    expect(r.ok).toBe(true);
    expect(r.unauthenticatedFields).toContain("batch_id");
  });

  it("position uses the anchored bounds", () => {
    const { ev, proof } = pair();
    const b = proof.batch;
    const r = AuditResource.verifyEvent(ev, proof, { merkle_root: b.merkle_root, first_seq: b.first_seq, last_seq: b.last_seq });
    expect(r.checks.position_in_batch).toBe(true);
  });
});
