/**
 * Orders resource.
 *
 *   POST   /v1/orders               place()       limit BUY of one outcome
 *   POST   /v1/orders/batch         placeBatch()
 *   GET    /v1/orders               list()        your most recent orders
 *   GET    /v1/orders/history       history()
 *   DELETE /v1/orders/{id}          cancel()
 *   POST   /v1/orders/cancel-all    cancelAll()   all resting orders, or one market's
 */

import type { APIPromise } from "../api-promise.js";
import type { RequestOptions } from "../request-options.js";
import type { Decimal, Envelope } from "../types.js";
import { Resource } from "./base.js";
import type { QueryParams } from "../http.js";

export interface PlaceOrderParams {
  marketId: string;
  /** The outcome to buy. */
  side: "yes" | "no";
  /** Limit price, 0.01..0.99. */
  price: Decimal | number;
  /** Shares, > 0. */
  size: Decimal | number;
  /**
   * Engine-side dedupe key. Generated once per call when omitted, so a retry
   * of the same call can never place a second order.
   */
  clientOrderId?: string;
  fundingMode?: string;
}

export interface ListOrdersParams {
  limit?: number;
}

export interface OrderHistoryParams {
  limit?: number;
  cursor?: string;
}

export interface OrderRow {
  id: string;
  market_id: string;
  side: string;
  action: string;
  kind: string;
  price: string;
  size: string;
  filled_size: string;
  status: string;
  created_at: string;
  updated_at: string;
  [k: string]: unknown;
}

export interface OrderList {
  orders: OrderRow[];
  count: number;
}

export interface BatchOrderResultItem {
  ok: boolean;
  index: number;
  client_order_id: string | null;
  data?: unknown;
  error?: { code: string; message: string };
}

export interface BatchOrdersResult {
  results: BatchOrderResultItem[];
  summary: { submitted: number; succeeded: number; failed: number; duration_ms: number };
}

function newClientOrderId(): string {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return "pax-sdk-" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function toWire(p: PlaceOrderParams): Record<string, unknown> {
  const side = String(p.side).toLowerCase();
  if (side !== "yes" && side !== "no") throw new Error("side must be 'yes' or 'no' (the outcome to buy)");
  const body: Record<string, unknown> = {
    market_id: p.marketId,
    side,
    price: String(p.price),
    size: String(p.size),
    client_order_id: p.clientOrderId ?? newClientOrderId(),
  };
  if (p.fundingMode !== undefined) body.funding_mode = p.fundingMode;
  return body;
}

export class OrdersResource extends Resource {
  place(params: PlaceOrderParams, opts?: RequestOptions): APIPromise<unknown> {
    const body = toWire(params); // built once: client_order_id is stable across retries
    return this._apiPromise<unknown>(() =>
      this._http.request<Envelope<unknown>>("POST", "/v1/orders", undefined, body, opts),
    );
  }

  placeBatch(orders: PlaceOrderParams[], opts?: RequestOptions): APIPromise<BatchOrdersResult> {
    const wire = orders.map(toWire);
    return this._apiPromise<BatchOrdersResult>(() =>
      this._http.request<Envelope<BatchOrdersResult>>("POST", "/v1/orders/batch", undefined, { orders: wire }, opts),
    );
  }

  list(params: ListOrdersParams = {}, opts?: RequestOptions): APIPromise<OrderList> {
    const query: QueryParams = { limit: params.limit };
    return this._apiPromise<OrderList>(() =>
      this._http.request<Envelope<OrderList>>("GET", "/v1/orders", query, undefined, opts),
    );
  }

  history(params: OrderHistoryParams = {}, opts?: RequestOptions): APIPromise<unknown> {
    const query: QueryParams = { limit: params.limit, cursor: params.cursor };
    return this._apiPromise<unknown>(() =>
      this._http.request<Envelope<unknown>>("GET", "/v1/orders/history", query, undefined, opts),
    );
  }

  cancel(orderId: string, opts?: RequestOptions): APIPromise<unknown> {
    return this._apiPromise<unknown>(() =>
      this._http.request<Envelope<unknown>>("DELETE", `/v1/orders/${encodeURIComponent(orderId)}`, undefined, undefined, opts),
    );
  }

  cancelAll(params: { marketId?: string } = {}, opts?: RequestOptions): APIPromise<unknown> {
    const body = params.marketId ? { market_id: params.marketId } : {};
    return this._apiPromise<unknown>(() =>
      this._http.request<Envelope<unknown>>("POST", "/v1/orders/cancel-all", undefined, body, opts),
    );
  }
}
