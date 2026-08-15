/**
 * Markets resource — discovery, candles, orderbook, public trades, creation.
 *
 * Endpoints wrapped:
 *   GET  /v1/markets                       list()
 *   GET  /v1/markets/{id}                  retrieve()
 *   POST /v1/markets                       create()
 *   GET  /v1/candles/{market_id}           candles()
 *   GET  /v1/orderbook/{market_id}         orderbook()
 *   GET  /v1/trades/{market_id}            trades()  (public tape)
 */

import type { APIPromise } from "../api-promise.js";
import type { PagePromise } from "../pagination.js";
import type { RequestOptions } from "../request-options.js";
import type {
  Candle,
  CandleInterval,
  Category,
  Envelope,
  ListEnvelope,
  Market,
  MarketStatus,
  MarketType,
  Orderbook,
  Trade,
} from "../types.js";
import { paginationParams, Resource } from "./base.js";
import type { QueryParams } from "../http.js";

export interface ListMarketsParams {
  category?: Category;
  marketType?: MarketType;
  status?: MarketStatus;
  cursor?: string;
  limit?: number;
}

export interface CreateMarketParams {
  templateId: string;
  params: Record<string, unknown>;
  creatorMetadata?: Record<string, unknown>;
}

export interface CandlesParams {
  outcomeId: string;
  interval?: CandleInterval;
  fromMs?: number;
  toMs?: number;
  limit?: number;
}

export interface OrderbookParams {
  outcomeId: string;
  depth?: number;
}

export interface MarketTradesParams {
  outcomeId?: string;
  cursor?: string;
  limit?: number;
}

export class MarketsResource extends Resource {
  /** List markets — auto-paginates. Iterate with `for await (const m of ...)`. */
  list(params: ListMarketsParams = {}, opts?: RequestOptions): PagePromise<Market> {
    const query = this._buildListQuery(params);
    const fetchNext = (cursor: string, ro?: RequestOptions): PagePromise<Market> =>
      this.list({ ...params, cursor }, ro);
    return this._pagePromise<Market>(
      () => this._http.request<ListEnvelope<Market>>("GET", "/v1/markets", query, undefined, opts),
      fetchNext,
      opts,
    );
  }

  retrieve(marketId: string, opts?: RequestOptions): APIPromise<Market> {
    return this._apiPromise<Market>(() =>
      this._http.request<Envelope<Market>>("GET", `/v1/markets/${encodeURIComponent(marketId)}`, undefined, undefined, opts),
    );
  }

  create(params: CreateMarketParams, opts?: RequestOptions): APIPromise<Market> {
    const body: Record<string, unknown> = {
      template_id: params.templateId,
      params: params.params,
    };
    if (params.creatorMetadata) body.creator_metadata = params.creatorMetadata;
    return this._apiPromise<Market>(() =>
      this._http.request<Envelope<Market>>("POST", "/v1/markets", undefined, body, opts),
    );
  }

  candles(marketId: string, params: CandlesParams, opts?: RequestOptions): APIPromise<Candle[]> {
    const query: QueryParams = {
      outcome_id: params.outcomeId,
      interval: params.interval ?? "1m",
      limit: params.limit ?? 500,
    };
    if (params.fromMs !== undefined) query.from_ms = params.fromMs;
    if (params.toMs !== undefined) query.to_ms = params.toMs;
    return this._apiPromise<Candle[]>(() =>
      this._http.request<Envelope<Candle[]>>("GET", `/v1/candles/${encodeURIComponent(marketId)}`, query, undefined, opts),
    );
  }

  orderbook(marketId: string, params: OrderbookParams, opts?: RequestOptions): APIPromise<Orderbook> {
    const query: QueryParams = {
      outcome_id: params.outcomeId,
      depth: params.depth ?? 20,
    };
    return this._apiPromise<Orderbook>(() =>
      this._http.request<Envelope<Orderbook>>("GET", `/v1/orderbook/${encodeURIComponent(marketId)}`, query, undefined, opts),
    );
  }

  /** Public trade tape for a market (all fills, not your fills). */
  trades(marketId: string, params: MarketTradesParams = {}, opts?: RequestOptions): PagePromise<Trade> {
    const query: QueryParams = { limit: params.limit ?? 50 };
    if (params.outcomeId) query.outcome_id = params.outcomeId;
    if (params.cursor) query.cursor = params.cursor;
    const fetchNext = (cursor: string, ro?: RequestOptions): PagePromise<Trade> =>
      this.trades(marketId, { ...params, cursor }, ro);
    return this._pagePromise<Trade>(
      () => this._http.request<ListEnvelope<Trade>>("GET", `/v1/trades/${encodeURIComponent(marketId)}`, query, undefined, opts),
      fetchNext,
      opts,
    );
  }

  private _buildListQuery(params: ListMarketsParams): QueryParams {
    const query = paginationParams({ limit: params.limit ?? 50, cursor: params.cursor });
    if (params.category) query.category = params.category;
    if (params.marketType) query.market_type = params.marketType;
    if (params.status) query.status = params.status;
    return query;
  }
}
