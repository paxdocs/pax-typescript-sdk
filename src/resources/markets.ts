/**
 * Markets resource.
 *
 *   GET  /v1/markets                       list()          paginated
 *   GET  /v1/markets/{id}                  retrieve()
 *   GET  /v1/markets/categories            categories()
 *   GET  /v1/markets/{id}/orderbook        orderbook()     public
 *   GET  /v1/markets/{id}/price-history    priceHistory()  public
 *   GET  /v1/markets/{id}/resolution       resolution()    public
 *   GET  /v1/markets/{id}/quote            quote()         public: average price, fee, depth
 *                                          waitForSettlement() until the market settles
 *   POST /v1/composer/markets              create()
 */

import { APIPromise } from "../api-promise.js";
import { CursorPage, PagePromise } from "../pagination.js";
import type { RequestOptions } from "../request-options.js";
import type { Envelope } from "../types.js";
import { Resource } from "./base.js";
import type { QueryParams } from "../http.js";
import { PaxRateLimitError, PaxServerError } from "../errors.js";
import { waitLoop } from "../wait.js";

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

export interface QuoteParams {
  /** The outcome. */
  side: "yes" | "no";
  /** Default "buy". */
  action?: "buy" | "sell";
  /** USDT to spend (buy). */
  amount?: number | string;
  /** Shares to sell (sell). */
  shares?: number | string;
}

/** What an order of this size would get right now, fee included. Nothing is placed. */
export interface Quote {
  market_id: string;
  side: "yes" | "no";
  action: "buy" | "sell";
  /** false when the market has no order book to walk. */
  book_routed: boolean;
  best_price: { yes: number | string | null; no: number | string | null };
  fill: {
    shares: number | string;
    /** Average price per share (decimal string). */
    avg_price: string;
    /** USDT paid (buy) or received (sell), fee included. */
    total_usdt: string;
    fee_usdt: string;
    best_price: string;
    worst_price: string;
    /** false when the book cannot fill the whole size. */
    filled_all: boolean;
  } | null;
}

export interface MarketResolution {
  market_id: string;
  /** open, pending_resolution or settled. */
  status: string;
  settled_outcome?: string | null;
  settled_outcome_index?: number | null;
  settled_at_ms?: number | null;
  pending_outcome?: string | null;
  [k: string]: unknown;
}

export interface WaitForSettlementOptions {
  /** Default 0: no limit (use `signal`). */
  timeoutMs?: number;
  /** Default 30 000 ms. */
  pollIntervalMs?: number;
  signal?: AbortSignal;
}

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

  /**
   * Price an order without placing it: average price, fee, total and whether the book fills it.
   * Public; no key needed.
   *
   *     const q = await pax.markets.quote(id, { side: "yes", amount: 25 });
   *     if (q.fill?.filled_all) console.log(q.fill.avg_price, q.fill.fee_usdt);
   */
  quote(marketId: string, params: QuoteParams, opts?: RequestOptions): APIPromise<Quote> {
    const action = params.action ?? "buy";
    const side = String(params.side).toLowerCase();
    if (side !== "yes" && side !== "no") throw new Error("quote: side must be 'yes' or 'no'");
    if (action !== "buy" && action !== "sell") throw new Error("quote: action must be 'buy' or 'sell'");
    const query: QueryParams = { side, action };
    if (action === "buy") {
      if (params.amount === undefined || !(Number(params.amount) > 0)) throw new Error("quote: a buy needs amount (USDT) > 0");
      query.amount = String(params.amount);
    } else {
      if (params.shares === undefined || !(Number(params.shares) > 0)) throw new Error("quote: a sell needs shares > 0");
      query.shares = String(params.shares);
    }
    return this._apiPromise<Quote>(() =>
      this._http.request<Envelope<Quote>>("GET", `/v1/markets/${encodeURIComponent(marketId)}/quote`, query, undefined, opts),
    );
  }

  /**
   * Wait until a market settles and return its resolution (status "settled", settled_outcome).
   * Throws PaxWaitTimeoutError / PaxWaitAbortedError. Transient errors (429, 5xx) are retried.
   */
  async waitForSettlement(marketId: string, o: WaitForSettlementOptions = {}): Promise<MarketResolution> {
    const r = await waitLoop<MarketResolution | null>({
      what: `market ${marketId} settlement`,
      intervalMs: Math.max(1_000, o.pollIntervalMs ?? 30_000),
      timeoutMs: o.timeoutMs ?? 0,
      signal: o.signal,
      read: async () => {
        try {
          const res = (await this.resolution(marketId)) as MarketResolution;
          return { state: res, done: String(res?.status ?? "").toLowerCase() === "settled" };
        } catch (e) {
          if (e instanceof PaxRateLimitError || e instanceof PaxServerError) return { state: null, done: false };
          throw e;
        }
      },
    });
    return r as MarketResolution;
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
