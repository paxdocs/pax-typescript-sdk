import { describe, expect, it } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { AuditResource, expectedProofLength, sha256Pure } from "../src/resources/audit.js";

const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/audit_seq_1866215.json", import.meta.url), "utf8"));

// Live-published batch #36937 (4 leaves, seq 1216790..1216793) and its anchored
// merkle_root. The verifier hashes the RAW 32-byte digests (sorted-pair SHA-256),
// matching the publisher. Hashing the hex strings instead yields the wrong root
// (the regression this suite guards against).
const ROOT = "d88ec39a9842420a17a3a1eb7b28ba38e0c65addfab659cfb1853a612bd2a81b";
const LEAVES = [
  "d9d7ab1756d6701e32345df160edcd6fde2f391d92f77e80e9f89a848c06d15a",
  "95dbef5fabf638ff9f37bb8b90bfbf62767bad5f4cdd18fb98aaefa1b3d3056d",
  "1dd4ed233edb578e0edf9771ed34aaf66aea8a6c531e32e8aedd5f8a92a62378",
  "263ccaa0884b697a0e4cd5ff6078c92049440c95396a7f8cda538e6490b2b472",
];

const hashPair = (a: string, b: string): string => {
  const A = Buffer.from(a, "hex"), B = Buffer.from(b, "hex");
  const [x, y] = Buffer.compare(A, B) <= 0 ? [A, B] : [B, A];
  return createHash("sha256").update(Buffer.concat([x, y])).digest("hex");
};
const P01 = hashPair(LEAVES[0], LEAVES[1]);
const P23 = hashPair(LEAVES[2], LEAVES[3]);
// sibling inclusion proof for each leaf index
const PROOFS = [[LEAVES[1], P23], [LEAVES[0], P23], [LEAVES[3], P01], [LEAVES[2], P01]];

describe("audit — Merkle inclusion verifier", () => {
  it("raw-byte sorted-pair SHA-256 reconstructs the published root", () => {
    expect(hashPair(P01, P23)).toBe(ROOT);
  });

  it("verifyProof (sync) accepts every valid leaf proof", () => {
    for (let i = 0; i < LEAVES.length; i++) {
      expect(AuditResource.verifyProof(LEAVES[i], ROOT, PROOFS[i], 2)).toBe(true);
    }
  });

  it("verifyProofAsync accepts every valid leaf proof", async () => {
    for (let i = 0; i < LEAVES.length; i++) {
      expect(await AuditResource.verifyProofAsync(LEAVES[i], ROOT, PROOFS[i], 2)).toBe(true);
    }
  });

  it("rejects a tampered leaf", async () => {
    const bad = "e" + LEAVES[0].slice(1);
    expect(AuditResource.verifyProof(bad, ROOT, PROOFS[0], 2)).toBe(false);
    expect(await AuditResource.verifyProofAsync(bad, ROOT, PROOFS[0], 2)).toBe(false);
  });

  it("rejects a tampered proof path", async () => {
    const badProof = [LEAVES[2], P23]; // wrong sibling
    expect(AuditResource.verifyProof(LEAVES[0], ROOT, badProof, 2)).toBe(false);
    expect(await AuditResource.verifyProofAsync(LEAVES[0], ROOT, badProof, 2)).toBe(false);
  });

  it("expectedProofLength", () => {
    expect([1, 2, 3, 4, 5, 8, 9, 18].map(expectedProofLength)).toEqual([0, 1, 2, 2, 3, 3, 4, 5]);
  });

  it("rejects an interior node presented as a leaf (second-preimage)", async () => {
    expect(hashPair(P01, P23)).toBe(ROOT);
    expect(AuditResource.verifyProof(P01, ROOT, [P23], 2)).toBe(false);
    expect(await AuditResource.verifyProofAsync(P01, ROOT, [P23], 2)).toBe(false);
  });

  it("rejects wrong length and non-32-byte elements", () => {
    expect(AuditResource.verifyProof(LEAVES[0], ROOT, [...PROOFS[0], P01], 2)).toBe(false);
    expect(AuditResource.verifyProof(LEAVES[0], ROOT, [LEAVES[1], P23.slice(0, -2)], 2)).toBe(false);
    expect(AuditResource.verifyProof(LEAVES[0].slice(0, -2), ROOT, PROOFS[0], 2)).toBe(false);
  });

  it("live event: hash recipe + full verification", () => {
    expect(AuditResource.verifyEventHash(FIXTURE.event)).toBe(true);
    const r = AuditResource.verifyEvent(FIXTURE.event, FIXTURE.proof);
    expect(r.ok).toBe(true);
    expect(r.expectedProofLength).toBe(5);
  });

  it("live event: tampering is detected", () => {
    expect(AuditResource.verifyEventHash({ ...FIXTURE.event, canonical: FIXTURE.event.canonical.replace('"NO"', '"YES"') })).toBe(false);
    expect(AuditResource.verifyEventHash({ ...FIXTURE.event, seq: FIXTURE.event.seq + 1 })).toBe(false);
    const truncated = { ...FIXTURE.proof, merkle_proof: FIXTURE.proof.merkle_proof.slice(0, -1) };
    expect(AuditResource.verifyEvent(FIXTURE.event, truncated).ok).toBe(false);
    expect(AuditResource.verifyEvent(FIXTURE.event, FIXTURE.proof, "0".repeat(64)).ok).toBe(false);
  });

  it("the old hex-string hashing does NOT match the root (regression guard)", () => {
    // Pre-fix behaviour: concat hex strings and hash their ASCII bytes.
    let h = LEAVES[0];
    for (const s of PROOFS[0]) {
      const [a, b] = h < s ? [h, s] : [s, h];
      h = createHash("sha256").update(a + b).digest("hex");
    }
    expect(h).not.toBe(ROOT);
  });
});

// verifyProof falls back to this self-contained SHA-256 wherever Node's crypto
// is not reachable synchronously (native ESM / browser / edge). It must be
// byte-identical to node:crypto, otherwise the fallback would reject authentic
// proofs on exactly those runtimes — a silent repeat of the original bug.
describe("audit — pure-JS SHA-256 fallback parity with node:crypto", () => {
  const toHex = (b: Uint8Array): string => Buffer.from(b).toString("hex");

  it("matches node:crypto for fixed vectors (empty, block-boundary sizes)", () => {
    for (const n of [0, 1, 31, 32, 55, 56, 57, 63, 64, 65, 100, 119, 120, 128, 200]) {
      const msg = randomBytes(n);
      expect(toHex(sha256Pure(new Uint8Array(msg)))).toBe(createHash("sha256").update(msg).digest("hex"));
    }
  });

  it("matches node:crypto across 500 random inputs", () => {
    for (let i = 0; i < 500; i++) {
      const msg = randomBytes(Math.floor(Math.random() * 300));
      expect(toHex(sha256Pure(new Uint8Array(msg)))).toBe(createHash("sha256").update(msg).digest("hex"));
    }
  });

  it("reconstructs the published root using ONLY the pure-JS hash (64-byte pairs)", () => {
    // Mirror verifyProof's byte logic but force sha256Pure, proving the fallback
    // alone reproduces batch #36937's anchored root.
    const pair = (a: Uint8Array, b: Uint8Array): Uint8Array => {
      const [x, y] = Buffer.compare(Buffer.from(a), Buffer.from(b)) <= 0 ? [a, b] : [b, a];
      const m = new Uint8Array(x.length + y.length);
      m.set(x, 0); m.set(y, x.length);
      return sha256Pure(m);
    };
    const bytes = (h: string): Uint8Array => new Uint8Array(Buffer.from(h, "hex"));
    const L = LEAVES.map(bytes);
    const root = pair(pair(L[0], L[1]), pair(L[2], L[3]));
    expect(Buffer.from(root).toString("hex")).toBe(ROOT);
  });
});

describe("3.0.1 field binding", () => {
  it("rejects a payload that differs from canonical", () => {
    const ev = JSON.parse(JSON.stringify(FIXTURE.event));
    ev.payload.result = ev.payload.result === "YES" ? "NO" : "YES";
    const r = AuditResource.verifyEvent(ev, FIXTURE.proof);
    expect(r.checks.event_hash).toBe(true);
    expect(r.checks.fields_match_canonical).toBe(false);
    expect(r.ok).toBe(false);
  });
  it("accepts lossless decimal strings for numbers", () => {
    const ev = JSON.parse(JSON.stringify(FIXTURE.event));
    const c = JSON.parse(ev.canonical);
    for (const [k, v] of Object.entries(c.payload)) if (typeof v === "number" && !Number.isInteger(v)) ev.payload[k] = String(v);
    expect(AuditResource.verifyEvent(ev, FIXTURE.proof).ok).toBe(true);
  });
  it("reports withheld canonical as not ok", () => {
    const ev = { ...JSON.parse(JSON.stringify(FIXTURE.event)), canonical: null, canonical_withheld: true };
    const r = AuditResource.verifyEvent(ev, FIXTURE.proof);
    expect(r.ok).toBe(false);
    expect(r.checks.merkle).toBe(true);
  });
});
