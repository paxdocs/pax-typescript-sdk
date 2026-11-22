/**
 * Markets resource.
 *
 *   GET  /v1/markets                       list()          paginated
 *   GET  /v1/markets/{id}                  retrieve()
 *   GET  /v1/markets/categories            categories()
 *   GET  /v1/markets/{id}/orderbook        orderbook()     public
 *   GET  /v1/markets/{id}/price-history    priceHistory()  public
 *   GET  /v1/markets/{id}/resolution       resolution()    public
 *   POST /v1/composer/markets              create()
 */

import { APIPromise } from "../api-promise.js";
import { CursorPage, PagePromise } from "../pagination.js";
import type { RequestOptions } from "../request-options.js";
import type { Envelope } from "../types.js";
import { Resource } from "./base.js";
import type { QueryParams } from "../http.js";

export interface ListMarketsParams {
  category?: string;
  q?: string;
  cursor?: string;
  limit?: number;
}

export interface CreateMarketParams {
  title: string;
  rulesText: string;
  resolutionRule: string;
  /** https:// URL of an allow-listed public data publisher. */
  primarySourceUrl: string;
  backupSourceUrls?: string[];
  cutoffTimeMs: number;
  resolutionDeadlineMs: number;
  edgeCasesText?: string;
  description?: string;
}

export type PriceHistoryRange = "1h" | "6h" | "1d" | "7d" | "30d" | "90d";

interface MarketListBody {
  data?: { markets?: Record<string, unknown>[]; page?: { next_cursor?: string | null } };
}

export class MarketsResource extends Resource {
  /** List markets; iterate every page with `for await (const m of pax.markets.list())`. */
  list(params: ListMarketsParams = {}, opts?: RequestOptions): PagePromise<Record<string, unknown>> {
    const query: QueryParams = { limit: params.limit, cursor: params.cursor, category: params.category, q: params.q };
    const fetchNext = (cursor: string, ro?: RequestOptions): PagePromise<Record<string, unknown>> =>
      this.list({ ...params, cursor }, ro);
    return new PagePromise<Record<string, unknown>>(async () => {
      const raw = await this._http.request<MarketListBody>("GET", "/v1/markets", query, undefined, opts);
      const items = raw.body?.data?.markets ?? [];
      const nextCursor = raw.body?.data?.page?.next_cursor ?? null;
      const page = new CursorPage<Record<string, unknown>>({
        data: items,
        nextCursor,
        hasMore: !!nextCursor,
        response: raw.response,
        fetchNext,
        requestOptions: opts,
      });
      return { data: page, response: raw.response };
    });
  }

  retrieve(marketId: string, opts?: RequestOptions): APIPromise<Record<string, unknown>> {
    return this._apiPromise<Record<string, unknown>>(() =>
      this._http.request<Envelope<Record<string, unknown>>>("GET", `/v1/markets/${encodeURIComponent(marketId)}`, undefined, undefined, opts),
    );
  }

  categories(opts?: RequestOptions): APIPromise<unknown> {
    return this._apiPromise<unknown>(() =>
      this._http.request<Envelope<unknown>>("GET", "/v1/markets/categories", undefined, undefined, opts),
    );
  }

  orderbook(marketId: string, opts?: RequestOptions): APIPromise<unknown> {
    return this._apiPromise<unknown>(() =>
      this._http.request<Envelope<unknown>>("GET", `/v1/markets/${encodeURIComponent(marketId)}/orderbook`, undefined, undefined, opts),
    );
  }

  priceHistory(marketId: string, params: { range?: PriceHistoryRange } = {}, opts?: RequestOptions): APIPromise<unknown> {
    const query: QueryParams = { range: params.range ?? "1d" };
    return this._apiPromise<unknown>(() =>
      this._http.request<Envelope<unknown>>("GET", `/v1/markets/${encodeURIComponent(marketId)}/price-history`, query, undefined, opts),
    );
  }

  resolution(marketId: string, opts?: RequestOptions): APIPromise<unknown> {
    return this._apiPromise<unknown>(() =>
      this._http.request<Envelope<unknown>>("GET", `/v1/markets/${encodeURIComponent(marketId)}/resolution`, undefined, undefined, opts),
    );
  }

  create(params: CreateMarketParams, opts?: RequestOptions): APIPromise<unknown> {
    const body: Record<string, unknown> = {
      title: params.title,
      rules_text: params.rulesText,
      resolution_rule: params.resolutionRule,
      primary_source_url: params.primarySourceUrl,
      cutoff_time_ms: params.cutoffTimeMs,
      resolution_deadline_ms: params.resolutionDeadlineMs,
    };
    if (params.backupSourceUrls?.length) body.backup_source_urls = params.backupSourceUrls;
    if (params.edgeCasesText !== undefined) body.edge_cases_text = params.edgeCasesText;
    if (params.description !== undefined) body.description = params.description;
    return this._apiPromise<unknown>(() =>
      this._http.request<Envelope<unknown>>("POST", "/v1/composer/markets", undefined, body, opts),
    );
  }
}
