/**
 * Orders resource — your orders.
 *
 *   POST   /v1/orders                       place()
 *   DELETE /v1/orders/{id}                  cancel()
 *   GET    /v1/account/orders               list()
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
}
