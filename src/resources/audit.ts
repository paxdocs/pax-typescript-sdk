/**
 * Audit resource — public no-auth verifier over PAX's hash-chained event
 * log + Merkle-batched anchor chain. Any third party (auditor, investor,
 * external verifier) can independently reconstruct + verify without trusting
 * PAX at all.
 *
 *   GET /v1/audit/status              status()
 *   GET /v1/audit/batches/latest      latestBatch()
 *   GET /v1/audit/batches/{num}       getBatch(num)
 *   GET /v1/audit/events/{seq}        getEvent(seq)
 *   GET /v1/audit/proof/{seq}         getProof(seq)
 *   GET /v1/audit/anchor/{num}        getAnchor(num)
 *
 * v2.2+ — Public Merkle audit chain surface. Algorithm is sorted-pair SHA-256
 * over the raw 32-byte digests (OpenZeppelin-style pair ordering, hashed with
 * SHA-256 — NOT keccak256). On-chain, verify with a SHA-256 sorted-pair verifier
 * (e.g. sha256(abi.encodePacked(a, b))); stock OZ `MerkleProof.verify` hashes
 * with keccak256 and will not match these roots.
 */

import type { APIPromise } from "../api-promise.js";
import type { RequestOptions } from "../request-options.js";
import type { Envelope } from "../types.js";
import { Resource } from "./base.js";

export interface AuditStatus {
  events: { total: number; first_at: string; last_at: string };
  batches: { total: number; anchored: number };
  latest_batch: AuditBatch | null;
  latest_anchor: Pick<AuditBatch, "batch_num" | "anchored_at" | "anchor_target" | "anchor_ref"> | null;
  anchor_lag_seconds: number | null;
  publisher_mode: string;
  verify_docs: string;
}

export interface AuditBatch {
  batch_num: number;
  batch_id: string;
  first_seq: number;
  last_seq: number;
  event_count: number;
  merkle_root: string;
  prev_batch_hash: string | null;
  created_at: string;
  anchored_at: string | null;
  anchor_target: string | null;
  anchor_ref: string | null;
  anchor_proof: Record<string, unknown> | null;
  anchor_public_url?: string | null;
}

export interface AuditEvent {
  event_id: string;
  seq: number;
  event_type: string;
  prev_event_hash: string;
  event_hash: string;
  payload: unknown;
  idempotency_key: string;
  created_at: string;
  emitter: string;
  schema_version: number;
  batch_id: string | null;
  batch_seq: number | null;
}

export interface MerkleProof {
  seq: number;
  event_hash: string;
  batch: Pick<AuditBatch, "batch_num" | "merkle_root" | "first_seq" | "last_seq" | "anchored_at" | "anchor_target" | "anchor_ref">;
  merkle_proof: string[];
  verify_algo: string;
  verify_snippet: string;
}

// ── Internal byte helpers (shared by verifyProof + verifyProofAsync) ─────────
// Kept isomorphic on purpose: no Node Buffer, no static node: imports. The rest
// of this SDK loads node-only bits behind `await import(...)` / globalThis
// checks so the package stays safe to import in browsers & edge runtimes; the
// local Merkle verifier upholds the same invariant.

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
    return this._apiPromise<AuditBatch>(() =>
      this._http.request<Envelope<AuditBatch>>("GET", `/v1/audit/batches/${batchNum}`, undefined, undefined, opts),
    );
  }

  getEvent(seq: number, opts?: RequestOptions): APIPromise<AuditEvent> {
    return this._apiPromise<AuditEvent>(() =>
      this._http.request<Envelope<AuditEvent>>("GET", `/v1/audit/events/${seq}`, undefined, undefined, opts),
    );
  }

  getProof(seq: number, opts?: RequestOptions): APIPromise<MerkleProof> {
    return this._apiPromise<MerkleProof>(() =>
      this._http.request<Envelope<MerkleProof>>("GET", `/v1/audit/proof/${seq}`, undefined, undefined, opts),
    );
  }

  getAnchor(batchNum: number, opts?: RequestOptions): APIPromise<AuditBatch> {
    return this._apiPromise<AuditBatch>(() =>
      this._http.request<Envelope<AuditBatch>>("GET", `/v1/audit/anchor/${batchNum}`, undefined, undefined, opts),
    );
  }

  /**
   * Verify a Merkle inclusion proof locally (client-side). Sorted-pair SHA-256
   * over the raw 32-byte digests — identical logic to the server-side batcher,
   * so callers can independently confirm inclusion without trusting the API.
   */
  static verifyProof(leaf: string, root: string, proof: string[]): boolean {
    // Synchronous, isomorphic verifier. Uses Node's native SHA-256 when a sync
    // `require` is available (Node CJS), else a self-contained SHA-256 — so it
    // runs in Node (CJS + ESM), browsers, Deno, Bun and edge runtimes without
    // crashing. For a non-blocking WebCrypto variant use verifyProofAsync().
    // Decode each hex digest to its raw 32 bytes, sort the pair by byte value,
    // concat the RAW bytes, then sha256 — matches the publisher and OpenZeppelin
    // bytes32 MerkleProof ordering. Hashing the hex STRINGS gives the wrong root.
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
    return bytesToHex(hash) === root;
  }

  /** Async variant using WebCrypto — works in browsers, Deno, Bun, edge runtimes. */
  static async verifyProofAsync(leaf: string, root: string, proof: string[]): Promise<boolean> {
    const subtle = (globalThis as any).crypto.subtle;
    // Decode each hex digest to its raw 32 bytes, sort by byte value, concat the
    // RAW bytes, then sha256 — matches the publisher. Hashing the hex strings is wrong.
    let hash = hexToBytes(leaf);
    for (const sibling of proof) {
      const sib = hexToBytes(sibling);
      const [a, b] = cmpBytes(hash, sib) <= 0 ? [hash, sib] : [sib, hash];
      const pair = new Uint8Array(a.length + b.length);
      pair.set(a, 0);
      pair.set(b, a.length);
      hash = new Uint8Array(await subtle.digest("SHA-256", pair));
    }
    return bytesToHex(hash) === root;
  }
}
