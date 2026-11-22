import { Resource } from "./base.js";
import { APIPromise } from "../api-promise.js";
import type { Envelope } from "../types.js";
import type { RequestOptions } from "../request-options.js";

/**
 * Settle resource — claim accrued fee revenue (v2.4+).
 *
 *   - `me()` — POST /v1/builders/me/settle: builder self-serve claim of their
 *     own execution + acquisition builder fees.
 *
 * Inserts a `withdrawal_state` row with the appropriate source tag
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
}
