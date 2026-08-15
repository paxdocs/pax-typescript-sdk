/**
 * Account resource — balances, positions, your trade history.
 *
 *   GET /v1/account                     retrieve()
 *   GET /v1/account/positions           positions()
 *   GET /v1/account/trades              trades()
 */

import type { APIPromise } from "../api-promise.js";
import type { PagePromise } from "../pagination.js";
import type { RequestOptions } from "../request-options.js";
import type { Account, Envelope, ListEnvelope, Position, Trade } from "../types.js";
import { paginationParams, Resource } from "./base.js";

export interface ListTradesParams {
  cursor?: string;
  limit?: number;
  marketId?: string;
}

export class AccountResource extends Resource {
  retrieve(opts?: RequestOptions): APIPromise<Account> {
    return this._apiPromise<Account>(() =>
      this._http.request<Envelope<Account>>("GET", "/v1/account", undefined, undefined, opts),
    );
  }

  positions(opts?: RequestOptions): APIPromise<Position[]> {
    return this._apiPromise<Position[]>(() =>
      this._http.request<Envelope<Position[]>>("GET", "/v1/account/positions", undefined, undefined, opts),
    );
  }

  trades(params: ListTradesParams = {}, opts?: RequestOptions): PagePromise<Trade> {
    const query = paginationParams({ limit: params.limit ?? 50, cursor: params.cursor });
    if (params.marketId) query.market_id = params.marketId;
    const fetchNext = (cursor: string, ro?: RequestOptions): PagePromise<Trade> =>
      this.trades({ ...params, cursor }, ro);
    return this._pagePromise<Trade>(
      () => this._http.request<ListEnvelope<Trade>>("GET", "/v1/account/trades", query, undefined, opts),
      fetchNext,
      opts,
    );
  }
}
