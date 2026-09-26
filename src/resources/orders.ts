/**
 * Orders resource — your orders (single + batch).
 *
 *   POST   /v1/orders                       place()
 *   DELETE /v1/orders/{id}                  cancel()
 *   GET    /v1/account/orders               list()
 *   POST   /v1/orders/batch                 placeBatch()    — v2.1+, up to 25 orders
 *   DELETE /v1/orders/batch                 cancelBatch()   — v2.1+, up to 50 orders
 */

import type { APIPromise } from "../api-promise.js";
import type { PagePromise } from "../pagination.js";
import type { RequestOptions } from "../request-options.js";
import type {
  Decimal,
  Envelope,
  ListEnvelope,
  Order,
  OrderStatus,
  OrderType,
  Side,
  TimeInForce,
} from "../types.js";
import { paginationParams, Resource } from "./base.js";

export interface PlaceOrderParams {
  marketId: string;
  outcomeId: string;
  side: Side;
  orderType: OrderType;
  size: Decimal | number;
  price?: Decimal | number;
  clientOrderId?: string;
  timeInForce?: TimeInForce;
}

export interface ListOrdersParams {
  status?: OrderStatus;
  cursor?: string;
  limit?: number;
}

/** Per-item result inside a batch response — one entry per input order. */
export interface BatchOrderResultItem {
  ok: boolean;
  index: number;
  client_order_id: string | null;
  data?: unknown;
  attribution?: {
    execution_builder_id?: string;
    acquisition_builder_id?: string | null;
    order_id?: string | null;
    write?: { ok: boolean; rowCount?: number; reason?: string };
  };
  error?: { code: string; message: string };
}

export interface BatchOrderSummary {
  submitted: number;
  succeeded: number;
  failed: number;
  duration_ms: number;
}

export interface BatchOrdersResult {
  results: BatchOrderResultItem[];
  summary: BatchOrderSummary;
}

export interface BatchCancelResultItem {
  ok: boolean;
  index: number;
  order_id?: string;
  data?: unknown;
  error?: { code: string; message: string };
}

export interface BatchCancelResult {
  results: BatchCancelResultItem[];
  summary: BatchOrderSummary;
}

export class OrdersResource extends Resource {
  place(params: PlaceOrderParams, opts?: RequestOptions): APIPromise<Order> {
    const body: Record<string, unknown> = {
      market_id: params.marketId,
      outcome_id: params.outcomeId,
      side: params.side,
      order_type: params.orderType,
      size: String(params.size),
    };
    if (params.price !== undefined) body.price = String(params.price);
    if (params.clientOrderId) body.client_order_id = params.clientOrderId;
    if (params.timeInForce) body.time_in_force = params.timeInForce;
    return this._apiPromise<Order>(() =>
      this._http.request<Envelope<Order>>("POST", "/v1/orders", undefined, body, opts),
    );
  }

  cancel(orderId: string, opts?: RequestOptions): APIPromise<Order> {
    return this._apiPromise<Order>(() =>
      this._http.request<Envelope<Order>>(
        "DELETE",
        `/v1/orders/${encodeURIComponent(orderId)}`,
        undefined,
        undefined,
        opts,
      ),
    );
  }

  list(params: ListOrdersParams = {}, opts?: RequestOptions): PagePromise<Order> {
    const query = paginationParams({ limit: params.limit ?? 50, cursor: params.cursor });
    if (params.status) query.status = params.status;
    const fetchNext = (cursor: string, ro?: RequestOptions): PagePromise<Order> =>
      this.list({ ...params, cursor }, ro);
    return this._pagePromise<Order>(
      () => this._http.request<ListEnvelope<Order>>("GET", "/v1/account/orders", query, undefined, opts),
      fetchNext,
      opts,
    );
  }

  /**
   * Place multiple orders in a single request (up to 25 per batch).
   *
   * Each order is processed sequentially by the CLOB engine (single-writer per
   * market). Response contains a `results` array with one entry per input order
   * (indexed) plus a `summary` with counts + duration. One bad order does not
   * fail the whole batch — inspect `results[i].ok` per item.
   *
   * Batch cap is env-tunable server-side (BATCH_ORDERS_MAX, default 25). Exceeding
   * returns `413 BATCH_TOO_LARGE`.
   */
  placeBatch(orders: PlaceOrderParams[], opts?: RequestOptions): APIPromise<BatchOrdersResult> {
    const wireOrders = orders.map((o) => {
      const body: Record<string, unknown> = {
        market_id: o.marketId,
        outcome_id: o.outcomeId,
        side: o.side,
        order_type: o.orderType,
        size: String(o.size),
      };
      if (o.price !== undefined)     body.price = String(o.price);
      if (o.clientOrderId)           body.client_order_id = o.clientOrderId;
      if (o.timeInForce)             body.time_in_force = o.timeInForce;
      return body;
    });
    return this._apiPromise<BatchOrdersResult>(() =>
      this._http.request<Envelope<BatchOrdersResult>>(
        "POST", "/v1/orders/batch", undefined, { orders: wireOrders }, opts,
      ),
    );
  }

  /**
   * Cancel multiple orders in a single request (up to 50 per batch).
   *
   * Each cancel is processed sequentially by the CLOB engine. Response mirrors
   * `placeBatch` shape — inspect `results[i].ok` per item. Batch cap env-tunable
   * server-side (BATCH_CANCEL_MAX, default 50).
   */
  cancelBatch(orderIds: string[], opts?: RequestOptions): APIPromise<BatchCancelResult> {
    return this._apiPromise<BatchCancelResult>(() =>
      this._http.request<Envelope<BatchCancelResult>>(
        "DELETE", "/v1/orders/batch", undefined, { orderIds }, opts,
      ),
    );
  }
}
