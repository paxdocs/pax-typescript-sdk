/**
 * Audit resource — public, no-auth access to the hash-chained event log and
 * its Merkle batches, plus offline verifiers.
 *
 *   GET /v1/audit/status              status()
 *   GET /v1/audit/batches/latest      latestBatch()
 *   GET /v1/audit/batches/{num}       getBatch(num)
 *   GET /v1/audit/events/{seq}        getEvent(seq)
 *   GET /v1/audit/proof/{seq}         getProof(seq)
 *   GET /v1/audit/anchor/{num}        getAnchor(num)
 *   (client-side)                     verify(seq), verifyEvent(), verifyEventHash(), verifyProof()
 *
 * Checks:
 *   1. event_hash == sha256_hex(utf8(prev_event_hash + canonical)); `canonical`
 *      is returned verbatim by getEvent().
 *   2. Merkle inclusion: leaf = event_hash; each level is SHA-256 over the
 *      sorted pair of RAW 32-byte digests (not keccak256, not hex strings); an
 *      odd level duplicates its last node.
 *   3. Proof length: a batch of n leaves needs exactly expectedProofLength(n)
 *      siblings. Any other length is rejected, so an interior node cannot be
 *      presented as a leaf (second-preimage).
 *
 * A root read from this API proves internal consistency only; compare it with
 * the batch's external anchor (getAnchor) for an independent check.
 */

import type { APIPromise } from "../api-promise.js";
import type { RequestOptions } from "../request-options.js";
import type { Envelope } from "../types.js";
import { Resource } from "./base.js";

export interface AuditStatus {
  events: { total: number; first_at_ms: number; last_at_ms: number };
  batches: { total: number; anchored: number };
  latest_batch: AuditBatch | null;
  latest_anchor: { batch_num: number; anchored_at_ms: number | null; anchor_target: string | null; anchor_ref: string | null } | null;
  anchor_lag_seconds: number | null;
  publisher_mode: string;
  verify_docs: string;
}

export interface AuditBatch {
  batch_num: number;
  batch_id?: string;
  first_seq: number;
  last_seq: number;
  event_count: number;
  merkle_root: string;
  prev_batch_hash: string | null;
  created_at_ms: number;
  anchored_at_ms: number | null;
  anchor_target: string | null;
  anchor_ref?: string | null;
  anchor_proof?: Record<string, unknown> | null;
  anchor_public_url?: string | null;
}

/** GET /v1/audit/anchor/{num} */
export interface AuditAnchor {
  batch_num: number;
  merkle_root: string;
  anchor_target: string | null;
  anchor_ref: string | null;
  anchored_at_ms: number | null;
  anchor_proof: Record<string, unknown> | null;
  anchor_public_url: string | null;
}

export interface AuditEvent {
  event_id: string;
  seq: number;
  event_type: string;
  prev_event_hash: string;
  event_hash: string;
  /** Display copy of the payload; numbers may be stringified. Hash `canonical`, not this. */
  payload: unknown;
  idempotency_key: string;
  created_at_ms: number;
  emitter: string;
  schema_version: number;
  batch_id: string | null;
  batch_seq: number | null;
  /** The exact string that was hashed: event_hash = sha256(prev_event_hash + canonical). */
  canonical: string;
  hash_recipe?: string;
}

export interface MerkleProof {
  seq: number;
  event_hash: string;
  batch: {
    batch_num: number;
    merkle_root: string;
    first_seq: number;
    last_seq: number;
    anchored_at_ms?: number | null;
    anchor_target?: string | null;
    anchor_ref?: string | null;
    anchor_public_url?: string | null;
  };
  merkle_proof: string[];
  leaf_index?: number;
  leaf_count?: number;
  expected_proof_length?: number;
  verify_algo?: string;
  verify_snippet?: string;
}

/** The anchored batch a proof is checked against (e.g. from the anchored object or your own record). */
export interface AnchoredBatch {
  merkle_root: string;
  first_seq: number;
  last_seq: number;
  /** When given, the proof's batch.batch_num must be this batch. */
  batch_num?: number;
}

export interface AuditVerification {
  ok: boolean;
  checks: Record<string, boolean>;
  leafCount?: number;
  expectedProofLength?: number;
  reason: string | null;
  /**
   * Where the Merkle root came from. "provided": the caller passed one (e.g. an anchored
   * root) — an independent check. "proof": none was passed, so the root is the one inside
   * the same API response; that proves the response is internally consistent, not that the
   * API is honest. A passed root must be a valid 64-hex root (bare, or an anchored batch's
   * merkle_root); anything else fails the check and never falls back to the proof's root.
   * `independent` is true only when the Merkle check ran against a valid passed root.
   */
  rootSource?: "provided" | "proof";
  independent?: boolean;
  /**
   * Served fields nothing verifiable commits to (not `canonical`, the Merkle root or the
   * anchored batch): `batch_id`, the server's internal label for a batch, and `hash_recipe`,
   * descriptive text. `ok` says nothing about them; identify a batch by `batch_num` /
   * `first_seq` / `last_seq` instead of `batch_id`.
   */
  unauthenticatedFields?: string[];
  /**
   * The same for the proof: served anchor bookkeeping and descriptive text that neither the
   * Merkle root nor the batch bounds commit to (`verify_algo`, `verify_snippet`,
   * `batch.anchored_at_ms`, `batch.anchor_target`, `batch.anchor_ref`,
   * `batch.anchor_public_url`), plus `batch.batch_num` unless an anchored batch naming a
   * `batch_num` was passed (then it is checked). `ok` says nothing about them.
   */
  unauthenticatedProofFields?: string[];
}

const UNAUTHENTICATED_FIELDS = ["batch_id", "hash_recipe"] as const;
const UNAUTHENTICATED_PROOF_FIELDS = ["verify_algo", "verify_snippet"] as const;
const UNAUTHENTICATED_BATCH_FIELDS = ["anchored_at_ms", "anchor_target", "anchor_ref", "anchor_public_url"] as const;

function isObj(x: unknown): x is Record<string, unknown> {
  return x !== null && typeof x === "object" && !Array.isArray(x);
}

/** Result of AuditResource.verifyChain over consecutive events. */
export interface AuditChainVerification {
  ok: boolean;
  /** Events checked, in seq order. */
  count: number;
  firstSeq: number | null;
  lastSeq: number | null;
  /** Every problem found: a seq gap, a prev_event_hash that is not the previous event_hash, an event whose own hash fails, a bound field that is missing or differs from canonical, or input that is not a list of events with integer seqs (seq_invalid, seq null). */
  breaks: Array<{ seq: number | null; problem: "seq_gap" | "prev_hash_mismatch" | "event_hash_invalid" | "duplicate_seq" | "fields_mismatch" | "seq_invalid" }>;
}

// ── Internal byte helpers (shared by verifyProof + verifyProofAsync) ─────────
// Kept isomorphic on purpose: no Node Buffer, no static node: imports. The rest
// of this SDK loads node-only bits behind `await import(...)` / globalThis
// checks so the package stays safe to import in browsers & edge runtimes; the
// local Merkle verifier upholds the same invariant.

const HEX32 = /^[0-9a-fA-F]{64}$/;
function isHex32(x: unknown): x is string {
  return typeof x === "string" && HEX32.test(x);
}

/** Number of siblings in a valid proof for a batch of `leafCount` leaves. */
export function expectedProofLength(leafCount: number): number {
  let n = Math.floor(Number(leafCount));
  if (!Number.isFinite(n) || n < 1) throw new Error("leafCount must be >= 1");
  let depth = 0;
  while (n > 1) {
    n = Math.ceil(n / 2);
    depth++;
  }
  return depth;
}

function validProofShape(leaf: unknown, root: unknown, proof: unknown, expectedLength: number): proof is string[] {
  if (!isHex32(leaf) || !isHex32(root)) return false;
  if (!Array.isArray(proof) || proof.length !== expectedLength) return false;
  return proof.every(isHex32);
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, "0");
  return s;
}

// Byte-value comparison (ascending) — the same ordering the publisher and the
// Solidity bytes32 `a < b` sorted-pair use.
function cmpBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

// Self-contained FIPS 180-4 SHA-256 (raw bytes in → 32 raw bytes out). Used as
// the synchronous fallback where Node's crypto is not reachable synchronously
// (native ESM, browser, edge). Pinned by tests to reproduce the server's
// published Merkle root, so it is byte-identical to node:crypto here.
// Exported for tests only; NOT part of the public API (index.ts re-exports
// named symbols explicitly and does not include this one).
export function sha256Pure(msg: Uint8Array): Uint8Array {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;

  const l = msg.length;
  const bitLen = l * 8;
  const k = (56 - ((l + 1) % 64) + 64) % 64; // zero-pad count so total % 64 === 0
  const total = l + 1 + k + 8;
  const m = new Uint8Array(total);
  m.set(msg, 0);
  m[l] = 0x80;
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  m[total - 8] = (hi >>> 24) & 0xff; m[total - 7] = (hi >>> 16) & 0xff;
  m[total - 6] = (hi >>> 8) & 0xff;  m[total - 5] = hi & 0xff;
  m[total - 4] = (lo >>> 24) & 0xff; m[total - 3] = (lo >>> 16) & 0xff;
  m[total - 2] = (lo >>> 8) & 0xff;  m[total - 1] = lo & 0xff;

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = ((m[off + i * 4] << 24) | (m[off + i * 4 + 1] << 16) | (m[off + i * 4 + 2] << 8) | m[off + i * 4 + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  const out = new Uint8Array(32);
  const hs = [h0, h1, h2, h3, h4, h5, h6, h7];
  for (let i = 0; i < 8; i++) {
    out[i * 4] = (hs[i] >>> 24) & 0xff; out[i * 4 + 1] = (hs[i] >>> 16) & 0xff;
    out[i * 4 + 2] = (hs[i] >>> 8) & 0xff; out[i * 4 + 3] = hs[i] & 0xff;
  }
  return out;
}

// Resolve a synchronous SHA-256(bytes)->bytes. Prefer Node's vetted crypto when
// a working `require` is present (Node CJS). In native ESM the bundler rewrites
// `require` to a shim that throws "Dynamic require of ..." — the try/catch
// swallows that and falls back to the self-contained implementation, so
// verifyProof stays synchronous and never crashes on any runtime.
function resolveSyncSha256(): (b: Uint8Array) => Uint8Array {
  if (typeof require === "function") {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const nodeCrypto: any = require("crypto");
      if (nodeCrypto && typeof nodeCrypto.createHash === "function") {
        return (bytes: Uint8Array): Uint8Array =>
          new Uint8Array(nodeCrypto.createHash("sha256").update(bytes).digest());
      }
    } catch {
      /* native ESM / no crypto — fall through to the pure-JS implementation */
    }
  }
  return sha256Pure;
}

export class AuditResource extends Resource {
  status(opts?: RequestOptions): APIPromise<AuditStatus> {
    return this._apiPromise<AuditStatus>(() =>
      this._http.request<Envelope<AuditStatus>>("GET", "/v1/audit/status", undefined, undefined, opts),
    );
  }

  latestBatch(opts?: RequestOptions): APIPromise<AuditBatch> {
    return this._apiPromise<AuditBatch>(() =>
      this._http.request<Envelope<AuditBatch>>("GET", "/v1/audit/batches/latest", undefined, undefined, opts),
    );
  }

  getBatch(batchNum: number, opts?: RequestOptions): APIPromise<AuditBatch> {
    assertIndex(batchNum, "batchNum", 0);
    return this._apiPromise<AuditBatch>(() =>
      this._http.request<Envelope<AuditBatch>>("GET", `/v1/audit/batches/${batchNum}`, undefined, undefined, opts),
    );
  }

  getEvent(seq: number, opts?: RequestOptions): APIPromise<AuditEvent> {
    assertIndex(seq, "seq", 1);
    return this._apiPromise<AuditEvent>(() =>
      this._http.request<Envelope<AuditEvent>>("GET", `/v1/audit/events/${seq}`, undefined, undefined, opts),
    );
  }

  getProof(seq: number, opts?: RequestOptions): APIPromise<MerkleProof> {
    assertIndex(seq, "seq", 1);
    return this._apiPromise<MerkleProof>(() =>
      this._http.request<Envelope<MerkleProof>>("GET", `/v1/audit/proof/${seq}`, undefined, undefined, opts),
    );
  }

  getAnchor(batchNum: number, opts?: RequestOptions): APIPromise<AuditAnchor> {
    assertIndex(batchNum, "batchNum", 0);
    return this._apiPromise<AuditAnchor>(() =>
      this._http.request<Envelope<AuditAnchor>>("GET", `/v1/audit/anchor/${batchNum}`, undefined, undefined, opts),
    );
  }

  /**
   * Fetch event + proof for `seq` and run every offline check (event hash,
   * same event, seq in batch, proof length, Merkle root). Pass `root` (e.g.
   * the anchored root) for a check independent of this API's batch record.
   */
  async verify(seq: number, options: { root?: string | AnchoredBatch } & RequestOptions = {}): Promise<AuditVerification> {
    const { root, ...opts } = options;
    assertIndex(seq, "seq", 1);
    const [event, proof] = await Promise.all([this.getEvent(seq, opts), this.getProof(seq, opts)]);
    return AuditResource.verifyEvent(event, proof, root);
  }

  /** Number of siblings in a valid proof for a batch of `leafCount` leaves. */
  static expectedProofLength(leafCount: number): number {
    return expectedProofLength(leafCount);
  }

  /**
   * Recompute event_hash = sha256(prev_event_hash + canonical) and check canonical.seq.
   * Never throws on JSON-shaped input: anything malformed is false.
   */
  static verifyEventHash(event: Pick<AuditEvent, "seq" | "prev_event_hash" | "event_hash" | "canonical">): boolean {
    try {
      if (!isObj(event)) return false;
      if (!isHex32(event.prev_event_hash) || !isHex32(event.event_hash) || typeof event.canonical !== "string") {
        return false;
      }
      // canonical must have exactly one reading (parseLossless refuses repeated keys) and
      // commit to the same seq, as a number of the same value.
      const c = parseCanonical(event.canonical);
      if (!isObj(c)) return false;
      if (!valueEqual(c.seq, event.seq, false)) return false;
      const sha256 = resolveSyncSha256();
      const bytes = new TextEncoder().encode(event.prev_event_hash.toLowerCase() + event.canonical);
      return bytesToHex(sha256(bytes)) === event.event_hash.toLowerCase();
    } catch {
      return false;
    }
  }

  /**
   * Run all checks for one event given getEvent() + getProof() data. Never throws on
   * JSON-shaped input: anything malformed is `ok: false` with a reason.
   */
  static verifyEvent(event: AuditEvent, proof: MerkleProof, root?: string | AnchoredBatch): AuditVerification {
    try {
      return AuditResource.verifyEventBody(event, proof, root);
    } catch (e) {
      return {
        ok: false,
        checks: {},
        reason: "malformed input (" + ((e as Error)?.name || "Error") + ")",
        rootSource: root === undefined || root === null ? "proof" : "provided",
        independent: false,
        unauthenticatedFields: [],
        unauthenticatedProofFields: [],
      };
    }
  }

  private static verifyEventBody(event: AuditEvent, proof: MerkleProof, root?: string | AnchoredBatch): AuditVerification {
    const checks: Record<string, boolean> = {};
    // A root read from the proof response only shows the API agrees with itself; a root the
    // caller supplies (the externally anchored one) is what makes the check independent. A
    // passed root must be usable: never fall back to the proof's own root behind a caller who
    // meant to check against something else.
    const rootSource: "provided" | "proof" = root === undefined || root === null ? "proof" : "provided";
    // An anchored batch ({merkle_root, first_seq, last_seq}) fixes the bounds too: the proof
    // length is derived from them, so the API cannot pick a batch size that fits its proof.
    const anchored = isObj(root) ? (root as unknown as Record<string, unknown>) : null;
    const candidate = anchored ? anchored.merkle_root : root;
    const rootHex = rootSource === "provided" && isHex32(candidate) ? candidate : null;
    const prov = {
      rootSource,
      independent: false, // set when the Merkle check actually runs against the passed root
      unauthenticatedFields: [] as string[],
      unauthenticatedProofFields: [] as string[],
    };
    if (!isObj(event) || !isObj(proof)) {
      return { ok: false, checks, reason: "event and proof must be objects", ...prov };
    }
    const ev = event as unknown as Record<string, unknown>;
    const pr = proof as unknown as Record<string, unknown>;
    prov.unauthenticatedFields = UNAUTHENTICATED_FIELDS.filter((f) => ev[f] !== undefined && ev[f] !== null);
    if (rootSource === "provided" && rootHex === null) {
      return { ok: false, checks, reason: (anchored ? "anchored batch merkle_root" : "root") + " must be a 64-hex Merkle root", ...prov };
    }
    if (pr.batch !== undefined && pr.batch !== null && !isObj(pr.batch)) {
      return { ok: false, checks, reason: "proof.batch must be an object", ...prov };
    }
    const batch = (pr.batch ?? {}) as Record<string, unknown>;
    checks.event_hash = AuditResource.verifyEventHash(event);
    // The hash proves only `canonical`; every bound field a caller reads must be served and must
    // be the value it commits to.
    checks.fields_match_canonical = fieldsMatchCanonical(event, { requireAll: true });
    checks.same_event =
      Number.isSafeInteger(event.seq) && pr.seq === event.seq && isHex32(pr.event_hash) &&
      pr.event_hash.toLowerCase() === String(event.event_hash).toLowerCase();
    const bounds = anchored ?? batch;
    const first = bounds.first_seq;
    const last = bounds.last_seq;
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || (first as number) < 1 || (last as number) < (first as number)) {
      return { ok: false, checks, reason: (anchored ? "anchored batch" : "proof.batch") + " has no valid first_seq/last_seq", ...prov };
    }
    let batchNumChecked = false;
    if (anchored) {
      const sameBounds = batch.first_seq === first && batch.last_seq === last;
      // The anchored batch_num (when the caller has one) must be the batch the proof names.
      const aNum = anchored.batch_num;
      const pNum = batch.batch_num;
      let sameNum = true;
      if (aNum !== undefined && aNum !== null) {
        batchNumChecked = true;
        sameNum = Number.isSafeInteger(aNum) && (pNum === undefined || pNum === null || pNum === aNum);
      }
      checks.batch_matches_anchor = sameBounds && sameNum;
    }
    const leafCount = (last as number) - (first as number) + 1;
    const expLen = expectedProofLength(leafCount);
    checks.seq_in_batch = Number.isSafeInteger(event.seq) && event.seq >= (first as number) && event.seq <= (last as number);
    // batch_seq is the event's 0-based position in its batch (the sealer stores the ordinal of seq
    // in the sealed range), so seq and the batch bounds fix it; a served batch_seq or proof
    // leaf_index that disagrees places the event somewhere else in the batch.
    const pos = Number.isSafeInteger(event.seq) ? event.seq - (first as number) : null;
    const bseq = ev.batch_seq as unknown;
    const leaf = pr.leaf_index;
    checks.position_in_batch =
      pos !== null &&
      (bseq === undefined || bseq === null || (Number.isSafeInteger(bseq) && bseq === pos)) &&
      (leaf === undefined || leaf === null || (Number.isSafeInteger(leaf) && leaf === pos));
    const serverLen = pr.expected_proof_length;
    checks.server_length_agrees = serverLen === undefined || serverLen === null || serverLen === expLen;
    // leaf_count is the batch size the bounds fix; a served one that disagrees describes another batch.
    const servedCount = pr.leaf_count;
    checks.leaf_count_agrees = servedCount === undefined || servedCount === null || servedCount === leafCount;
    prov.independent = rootHex !== null;
    checks.merkle = AuditResource.verifyProof(
      event.event_hash, (rootHex ?? batch.merkle_root) as string, pr.merkle_proof as string[], expLen,
    );
    prov.unauthenticatedProofFields = [
      ...UNAUTHENTICATED_PROOF_FIELDS.filter((f) => pr[f] !== undefined && pr[f] !== null),
      ...UNAUTHENTICATED_BATCH_FIELDS.filter((f) => batch[f] !== undefined && batch[f] !== null).map((f) => "batch." + f),
      ...(batch.batch_num !== undefined && batch.batch_num !== null && !batchNumChecked ? ["batch.batch_num"] : []),
    ];
    const failed = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
    if ((event as any).canonical_withheld) {
      return {
        ok: false,
        checks,
        leafCount,
        expectedProofLength: expLen,
        ...prov,
        reason:
          "canonical withheld for this event (account identifiers redacted); only Merkle inclusion was checked. " +
          "Fetch it with the key of the account it names to verify content.",
      };
    }
    return {
      ok: failed.length === 0,
      checks,
      leafCount,
      expectedProofLength: expLen,
      reason: failed.length ? `failed: ${failed.join(", ")}` : null,
      ...prov,
    };
  }

  /**
   * Check that consecutive events form one unbroken hash chain: seqs are contiguous, each
   * event's prev_event_hash is the previous event's event_hash, every event's own event_hash
   * recomputes, and every bound field canonical carries is served with the value it commits to
   * (as in verifyEvent, so an event with its payload removed is a break). verifyEvent checks one
   * event against itself and its proof; it cannot see a deleted or reordered predecessor — this
   * can, over the range you pass. Pass getEvent() data for a contiguous seq range (any order).
   * Never throws on JSON-shaped input.
   */
  static verifyChain(events: Array<Pick<AuditEvent, "seq" | "prev_event_hash" | "event_hash" | "canonical"> & Partial<AuditEvent>>): AuditChainVerification {
    const invalid = (count: number): AuditChainVerification => ({
      ok: false, count, firstSeq: null, lastSeq: null, breaks: count ? [{ seq: null, problem: "seq_invalid" }] : [],
    });
    try {
      if (!Array.isArray(events)) return invalid(0);
      if (!events.length || !events.every((e) => isObj(e) && Number.isSafeInteger(e.seq))) return invalid(events.length);
      const sorted = [...events].sort((a, b) => a.seq - b.seq);
      const breaks: AuditChainVerification["breaks"] = [];
      for (let k = 0; k < sorted.length; k++) {
        const e = sorted[k]!;
        if (!AuditResource.verifyEventHash(e)) breaks.push({ seq: e.seq, problem: "event_hash_invalid" });
        // Every bound field canonical carries must be served, with the value canonical commits to.
        else if (!fieldsMatchCanonical(e, { requireAll: true })) breaks.push({ seq: e.seq, problem: "fields_mismatch" });
        if (k === 0) continue;
        const p = sorted[k - 1]!;
        if (e.seq === p.seq) { breaks.push({ seq: e.seq, problem: "duplicate_seq" }); continue; }
        if (e.seq !== p.seq + 1) breaks.push({ seq: e.seq, problem: "seq_gap" });
        else if (String(e.prev_event_hash).toLowerCase() !== String(p.event_hash).toLowerCase()) {
          breaks.push({ seq: e.seq, problem: "prev_hash_mismatch" });
        }
      }
      return {
        ok: breaks.length === 0,
        count: sorted.length,
        firstSeq: sorted[0]!.seq,
        lastSeq: sorted[sorted.length - 1]!.seq,
        breaks,
      };
    } catch {
      return invalid(Array.isArray(events) ? events.length : 0);
    }
  }

  /**
   * Verify a Merkle inclusion proof locally. Synchronous and isomorphic
   * (node:crypto when a sync `require` exists, else a built-in SHA-256).
   *
   * @param leaf          the event's event_hash (64 hex chars)
   * @param root          the batch merkle_root (64 hex chars)
   * @param proof         sibling hashes, leaf level first (64 hex chars each)
   * @param expectedLength expectedProofLength(leafCount) — required; any other
   *                      proof length is rejected (second-preimage guard)
   */
  static verifyProof(leaf: string, root: string, proof: string[], expectedLength: number): boolean {
    if (!validProofShape(leaf, root, proof, expectedLength)) return false;
    const sha256 = resolveSyncSha256();
    let hash = hexToBytes(leaf);
    for (const sibling of proof) {
      const sib = hexToBytes(sibling);
      const [a, b] = cmpBytes(hash, sib) <= 0 ? [hash, sib] : [sib, hash];
      const pair = new Uint8Array(a.length + b.length);
      pair.set(a, 0);
      pair.set(b, a.length);
      hash = sha256(pair);
    }
    return bytesToHex(hash) === root.toLowerCase();
  }

  /** WebCrypto variant of verifyProof (same rules, including expectedLength). */
  static async verifyProofAsync(leaf: string, root: string, proof: string[], expectedLength: number): Promise<boolean> {
    if (!validProofShape(leaf, root, proof, expectedLength)) return false;
    const subtle = (globalThis as any).crypto.subtle;
    let hash = hexToBytes(leaf);
    for (const sibling of proof) {
      const sib = hexToBytes(sibling);
      const [a, b] = cmpBytes(hash, sib) <= 0 ? [hash, sib] : [sib, hash];
      const pair = new Uint8Array(a.length + b.length);
      pair.set(a, 0);
      pair.set(b, a.length);
      hash = new Uint8Array(await subtle.digest("SHA-256", pair));
    }
    return bytesToHex(hash) === root.toLowerCase();
  }
}

// Real events nest a few levels; this bound keeps the recursive parser and the field comparison far
// from the engine's stack limit (and matches the Python SDK).
const MAX_CANONICAL_DEPTH = 64;

/** Deepest [ / { nesting in `text`, ignoring brackets inside JSON strings. */
function nestingDepth(text: string): number {
  let depth = 0, deepest = 0, inStr = false, esc = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') inStr = true;
    else if (ch === "[" || ch === "{") { if (++depth > deepest) deepest = depth; }
    else if (ch === "]" || ch === "}") depth--;
  }
  return deepest;
}

/** `canonical` parsed strictly (parseLossless), or null when it is not one bounded JSON reading. */
function parseCanonical(text: string): unknown {
  if (nestingDepth(text) > MAX_CANONICAL_DEPTH) return null;
  try {
    return parseLossless(text);
  } catch {
    return null;
  }
}

const BOUND_FIELDS = ["seq", "event_type", "payload", "event_id", "emitter", "schema_version", "idempotency_key"] as const;
// A served decimal string that may stand for a JSON number in `canonical`: plain decimal
// notation only (no exponent, no leading "+" or ".", no surrounding space).
const PLAIN_DECIMAL_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

/** A JSON number kept as its source text (see parseLossless). */
class JsonNumber {
  constructor(readonly text: string) {}
}

/**
 * JSON.parse that keeps every number as its exact source text. `JSON.parse` turns numbers
 * into doubles, which silently drops digits past ~16 significant figures — two different
 * amounts can then compare equal. Throws on malformed input, and on an object that repeats a
 * key: JSON parsers disagree on which copy wins, so such a `canonical` would not have exactly
 * one reading.
 */
export function parseLossless(text: string): unknown {
  let i = 0;
  const ws = () => { while (i < text.length && " \t\n\r".includes(text[i]!)) i++; };
  const fail = (): never => { throw new SyntaxError("invalid JSON at " + i); };
  const value = (): unknown => {
    ws();
    const ch = text[i];
    if (ch === "{") {
      i++; const o: Record<string, unknown> = {}; ws();
      if (text[i] === "}") { i++; return o; }
      for (;;) {
        ws(); if (text[i] !== "\"") fail();
        const k = str(); ws(); if (text[i] !== ":") fail(); i++;
        if (Object.prototype.hasOwnProperty.call(o, k)) throw new SyntaxError("duplicate key in canonical: " + JSON.stringify(k));
        // defineProperty, so a "__proto__" key is stored as data and never sets the prototype
        Object.defineProperty(o, k, { value: value(), enumerable: true, writable: true, configurable: true }); ws();
        if (text[i] === ",") { i++; continue; }
        if (text[i] === "}") { i++; return o; }
        fail();
      }
    }
    if (ch === "[") {
      i++; const a: unknown[] = []; ws();
      if (text[i] === "]") { i++; return a; }
      for (;;) {
        a.push(value()); ws();
        if (text[i] === ",") { i++; continue; }
        if (text[i] === "]") { i++; return a; }
        fail();
      }
    }
    if (ch === "\"") return str();
    if (text.startsWith("true", i)) { i += 4; return true; }
    if (text.startsWith("false", i)) { i += 5; return false; }
    if (text.startsWith("null", i)) { i += 4; return null; }
    const m = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(i));
    if (!m) fail();
    i += m![0].length;
    return new JsonNumber(m![0]);
  };
  const str = (): string => {
    const start = i;
    i++;
    while (i < text.length && text[i] !== "\"") { if (text[i] === "\\") i++; i++; }
    if (text[i] !== "\"") fail();
    i++;
    return JSON.parse(text.slice(start, i)) as string;
  };
  const out = value();
  ws();
  if (i !== text.length) fail();
  return out;
}

/** Exact decimal identity of a numeric literal: sign + significant digits + exponent. */
function decimalKey(t: string): string | null {
  const m = /^(-?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(t.trim());
  if (!m || (m[2] === "" && (m[3] ?? "") === "")) return null;
  const frac = m[3] ?? "";
  let digits = (m[2] + frac).replace(/^0+/, "");
  let exp = Number(m[4] ?? 0) - frac.length;
  if (!digits) return "0";
  while (digits.endsWith("0")) { digits = digits.slice(0, -1); exp += 1; }
  return (m[1] === "-" ? "-" : "") + digits + "e" + exp;
}

function isJsNumber(v: unknown): boolean {
  return (typeof v === "number" && Number.isFinite(v)) || typeof v === "bigint";
}

function numKey(v: unknown): string | null {
  if (v instanceof JsonNumber) return decimalKey(v.text);
  if (typeof v === "number") return Number.isFinite(v) ? decimalKey(String(v)) : null;
  if (typeof v === "bigint") return decimalKey(v.toString());
  return null;
}

/**
 * `c` (parsed from canonical) and `v` (as served) are the same JSON value. Types must match:
 * a string equals only the identical string, a number only a number of the same exact decimal
 * value (never through a double; a JS number is taken at its shortest round-trip text),
 * true/false/null only themselves, objects and arrays member by member. With
 * `losslessNumbers` (inside `payload` only) a canonical number may also be served as its plain
 * decimal string, because the API returns numbers a double cannot hold exactly that way. A
 * canonical string served as a number never matches.
 */
function valueEqual(c: unknown, v: unknown, losslessNumbers: boolean): boolean {
  if (c === null || typeof c === "boolean") return v === c;
  if (c instanceof JsonNumber) {
    const ck = decimalKey(c.text);
    if (ck === null) return false;
    if (isJsNumber(v)) return numKey(v) === ck;
    if (losslessNumbers && typeof v === "string" && PLAIN_DECIMAL_RE.test(v)) return decimalKey(v) === ck;
    return false;
  }
  if (typeof c === "string") return typeof v === "string" && v === c;
  if (Array.isArray(c)) {
    return Array.isArray(v) && v.length === c.length && c.every((x, i) => valueEqual(x, v[i], losslessNumbers));
  }
  if (typeof c === "object") {
    if (!v || typeof v !== "object" || Array.isArray(v)) return false;
    const ck = Object.keys(c as object).sort();
    const vk = Object.keys(v as object).sort();
    if (ck.length !== vk.length || ck.some((k, i) => k !== vk[i])) return false;
    return ck.every((k) => valueEqual((c as any)[k], (v as any)[k], losslessNumbers));
  }
  return false;
}

/**
 * True when every bound top-level field equals its value inside the hashed `canonical`.
 * `canonical` must have exactly one reading (no repeated keys). Top-level fields must match in
 * type and value; inside `payload` a canonical number may be served as its plain decimal string.
 */
export function fieldsMatchCanonical(event: Partial<AuditEvent>, options: { requireAll?: boolean } = {}): boolean {
  try {
    return fieldsMatchCanonicalImpl(event, options);
  } catch {
    return false; // a verifier answers false, it does not throw at the caller
  }
}

function fieldsMatchCanonicalImpl(event: Partial<AuditEvent>, options: { requireAll?: boolean }): boolean {
  if (!isObj(event) || typeof event.canonical !== "string") return false;
  const c: any = parseCanonical(event.canonical);
  if (!isObj(c)) return false;
  for (const f of BOUND_FIELDS) {
    if (!(f in event)) {
      // requireAll (verifyEvent): a field canonical commits to must be served, or a reader
      // falls back to a value nothing proves.
      if (options.requireAll && f in c) return false;
      continue;
    }
    if (!(f in c)) return false;
    if (!valueEqual(c[f], (event as any)[f], f === "payload")) return false;
  }
  // created_at_ms is served for canonical's created_at (an ISO timestamp), truncated to ms.
  if ("created_at_ms" in event) {
    if (!("created_at" in c) || typeof c.created_at !== "string") return false;
    const ms = isoToMs(c.created_at);
    if (ms === null || (event as any).created_at_ms !== ms) return false;
  } else if (options.requireAll && "created_at" in c) {
    return false;
  }
  return true;
}

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:?\d{2})$/;
/**
 * Milliseconds since the epoch for an ISO-8601 timestamp, sub-millisecond digits truncated.
 * Every component must be in range (year 0001-9999, a real calendar day, hour 0-23, minute and
 * second 0-59, offset hours 0-23 and minutes 0-59); anything else is null. Date.UTC would roll
 * month 13 into next January and read years 0-99 as 1900-1999, so it is not used. Same rules as
 * the Python SDK's _iso_to_ms.
 */
export function isoToMs(text: string): number | null {
  if (typeof text !== "string") return null;
  const m = ISO_RE.exec(text);
  if (!m) return null;
  const [, ys, mos, ds, hs, mis, ses, frac = "", zone] = m;
  const y = +ys!, mo = +mos!, d = +ds!, h = +hs!, mi = +mis!, se = +ses!;
  if (y < 1 || mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
  if (h > 23 || mi > 59 || se > 59) return null;
  let offMin = 0;
  if (zone !== "Z") {
    const z = zone!.replace(":", "");
    const zh = Number(z.slice(1, 3)), zm = Number(z.slice(3, 5));
    if (zh > 23 || zm > 59) return null;
    offMin = (z[0] === "+" ? 1 : -1) * (zh * 60 + zm);
  }
  // Days from 1970-01-01 to y-mo-d (proleptic Gregorian), exact for every year 1-9999.
  const yy = mo <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (mo + (mo > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  const days = era * 146097 + doe - 719468;
  return ((days * 24 + h) * 60 + mi - offMin) * 60000 + se * 1000 + Number((frac + "000").slice(0, 3));
}

function daysInMonth(y: number, mo: number): number {
  if (mo === 2) return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
  return mo === 4 || mo === 6 || mo === 9 || mo === 11 ? 30 : 31;
}

/** Path segments are interpolated into URLs: only a non-negative safe integer is accepted. */
function assertIndex(n: unknown, name: string, min: number): asserts n is number {
  if (!Number.isSafeInteger(n) || (n as number) < min) {
    throw new TypeError(`${name} must be an integer >= ${min}`);
  }
}
