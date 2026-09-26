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
 * v2.2+ — Public Merkle audit chain surface. Algorithm is OpenZeppelin
 * sorted-pair sha256, so Solidity `MerkleProof.verify` can verify proofs
 * on-chain without changes.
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
   * Verify a Merkle inclusion proof locally (client-side). Mirrors
   * OpenZeppelin's sorted-pair sha256 algorithm — identical logic to the
   * server-side batcher, so callers can independently confirm inclusion
   * without trusting the API response.
   */
  static verifyProof(leaf: string, root: string, proof: string[]): boolean {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const crypto: any = (globalThis as any).crypto || require("crypto");
    let hash = leaf;
    for (const sibling of proof) {
      const [a, b] = hash < sibling ? [hash, sibling] : [sibling, hash];
      if (crypto.subtle && typeof crypto.subtle.digest === "function") {
        throw new Error("Use verifyProofAsync() in browser/edge runtimes (WebCrypto is async)");
      }
      hash = crypto.createHash("sha256").update(a + b).digest("hex");
    }
    return hash === root;
  }

  /** Async variant using WebCrypto — works in browsers, Deno, Bun, edge runtimes. */
  static async verifyProofAsync(leaf: string, root: string, proof: string[]): Promise<boolean> {
    const enc = new TextEncoder();
    async function sha(s: string): Promise<string> {
      const buf = await (globalThis as any).crypto.subtle.digest("SHA-256", enc.encode(s));
      return Array.from(new Uint8Array(buf)).map((b) => (b as number).toString(16).padStart(2, "0")).join("");
    }
    let hash = leaf;
    for (const sibling of proof) {
      const [a, b] = hash < sibling ? [hash, sibling] : [sibling, hash];
      hash = await sha(a + b);
    }
    return hash === root;
  }
}
