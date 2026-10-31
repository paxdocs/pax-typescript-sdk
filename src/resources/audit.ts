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
    // Node sync path (uses node:crypto). In browsers/edge use verifyProofAsync().
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const nodeCrypto: any = require("crypto");
    if (typeof nodeCrypto.createHash !== "function") {
      throw new Error("Use verifyProofAsync() in browser/edge runtimes (WebCrypto is async)");
    }
    // Decode each hex digest to its raw 32 bytes, sort the pair by byte value,
    // concat the RAW bytes, then sha256 — matches the publisher and OpenZeppelin
    // bytes32 MerkleProof ordering. Hashing the hex STRINGS gives the wrong root.
    let hash = Buffer.from(leaf, "hex");
    for (const sibling of proof) {
      const sib = Buffer.from(sibling, "hex");
      const [a, b] = Buffer.compare(hash, sib) <= 0 ? [hash, sib] : [sib, hash];
      hash = nodeCrypto.createHash("sha256").update(Buffer.concat([a, b])).digest();
    }
    return hash.toString("hex") === root;
  }

  /** Async variant using WebCrypto — works in browsers, Deno, Bun, edge runtimes. */
  static async verifyProofAsync(leaf: string, root: string, proof: string[]): Promise<boolean> {
    const subtle = (globalThis as any).crypto.subtle;
    // Decode each hex digest to its raw 32 bytes, sort by byte value, concat the
    // RAW bytes, then sha256 — matches the publisher. Hashing the hex strings is wrong.
    const hexToBytes = (hex: string): Uint8Array => {
      const out = new Uint8Array(hex.length / 2);
      for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
      return out;
    };
    const bytesToHex = (bytes: Uint8Array): string =>
      Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
    const cmp = (a: Uint8Array, b: Uint8Array): number => {
      const n = Math.min(a.length, b.length);
      for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i];
      return a.length - b.length;
    };
    let hash = hexToBytes(leaf);
    for (const sibling of proof) {
      const sib = hexToBytes(sibling);
      const [a, b] = cmp(hash, sib) <= 0 ? [hash, sib] : [sib, hash];
      const pair = new Uint8Array(a.length + b.length);
      pair.set(a, 0);
      pair.set(b, a.length);
      hash = new Uint8Array(await subtle.digest("SHA-256", pair));
    }
    return bytesToHex(hash) === root;
  }
}
