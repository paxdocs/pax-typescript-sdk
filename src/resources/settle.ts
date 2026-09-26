import { Resource } from "./base.js";
import { APIPromise } from "../api-promise.js";
import type { Envelope } from "../types.js";
import type { RequestOptions } from "../request-options.js";

/**
 * Settle resource — claim accrued fee revenue (v2.4+).
 *
 * Three surfaces:
 *   - `me()`             — builder self-serve claim of their own execution +
 *                          acquisition builder fees. Uses api-key auth.
 *   - `adminBuilder()`   — admin claim of a specific builder's accrued fees.
 *                          Requires X-Admin-Key header.
 *   - `adminCreator()`   — admin claim of a market creator's FEE_MARKET_CREATOR
 *                          fees. Requires X-Admin-Key header.
 *
 * All three insert a `withdrawal_state` row with the appropriate source tag
 * and mark the underlying `financial_event` rows settled. The existing
 * withdrawal pipeline delivers USDT to the provided address.
 */

export interface SettleParams {
  address: string;
  asset?: string;
  network?: string;
  min_amount?: number;
}

export interface SettleResult {
  withdrawal_state_id: string;
  user_id: string;
  asset: string;
  amount: number;
  event_count: number;
  network: string;
  address: string;
  status: string;
  note?: string;
}

export class SettleResource extends Resource {
  /** Builder self-serve settle — POST /v1/builders/me/settle. */
  me(params: SettleParams, opts?: RequestOptions): APIPromise<SettleResult> {
    const body = {
      address: params.address,
      asset: params.asset ?? "USDT",
      network: params.network ?? "polygon",
      min_amount: params.min_amount ?? 0,
    };
    return this._apiPromise<SettleResult>(() =>
      this._http.request<Envelope<SettleResult>>("POST", "/v1/builders/me/settle", undefined, body, opts),
    );
  }

  /** Admin settle a specific builder's fees — POST /v1/admin/builders/{userId}/settle.
   * Requires X-Admin-Key header. */
  adminBuilder(userId: string, params: SettleParams, adminKey: string, opts?: RequestOptions): APIPromise<SettleResult> {
    const body = {
      address: params.address,
      asset: params.asset ?? "USDT",
      network: params.network ?? "polygon",
      min_amount: params.min_amount ?? 0,
    };
    const mergedOpts: RequestOptions = {
      ...(opts || {}),
      headers: { ...((opts?.headers) || {}), "X-Admin-Key": adminKey },
    };
    return this._apiPromise<SettleResult>(() =>
      this._http.request<Envelope<SettleResult>>("POST", `/v1/admin/builders/${encodeURIComponent(userId)}/settle`, undefined, body, mergedOpts),
    );
  }

  /** Admin settle a market creator's fees — POST /v1/admin/creators/{userId}/settle. */
  adminCreator(userId: string, params: SettleParams, adminKey: string, opts?: RequestOptions): APIPromise<SettleResult> {
    const body = {
      address: params.address,
      asset: params.asset ?? "USDT",
      network: params.network ?? "polygon",
      min_amount: params.min_amount ?? 0,
    };
    const mergedOpts: RequestOptions = {
      ...(opts || {}),
      headers: { ...((opts?.headers) || {}), "X-Admin-Key": adminKey },
    };
    return this._apiPromise<SettleResult>(() =>
      this._http.request<Envelope<SettleResult>>("POST", `/v1/admin/creators/${encodeURIComponent(userId)}/settle`, undefined, body, mergedOpts),
    );
  }
}
