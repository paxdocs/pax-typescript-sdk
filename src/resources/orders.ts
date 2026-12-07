/**
 * Orders resource.
 *
 *   POST   /v1/orders               place()       limit BUY of one outcome
 *   POST   /v1/orders/batch         placeBatch()
 *   GET    /v1/orders               list()        your most recent orders
 *   GET    /v1/orders/history       history()
 *   DELETE /v1/orders/{id}          cancel()
 *   POST   /v1/orders/cancel-all    cancelAll()   all resting orders, or one market's
 *                                   waitForFill() until an order is filled / final
 */

import type { APIPromise } from "../api-promise.js";
import type { RequestOptions } from "../request-options.js";
import type { Decimal, Envelope } from "../types.js";
import { Resource } from "./base.js";
import type { QueryParams } from "../http.js";
import { isTransientWaitError, waitLoop } from "../wait.js";

export interface PlaceOrderParams {
  marketId: string;
  /** The outcome. */
  side: "yes" | "no";
  /** "buy" (default) opens or adds to the outcome; "sell" sells shares of it you hold. */
  action?: "buy" | "sell";
  /**
   * "limit" (default) rests until filled or cancelled; "market" fills what the book offers now and
   * takes no price; "ioc" / "fok" fill now within the price (partly / all or nothing); "post_only"
   * is rejected instead of taking liquidity.
   */
  orderType?: "limit" | "market" | "ioc" | "fok" | "post_only";
  /** Limit price, 0.0001..0.9999. Required except for orderType "market", which must omit it. */
  price?: Decimal | number;
  /** Shares, > 0. */
  size: Decimal | number;
  /**
   * Engine-side dedupe key. Generated once per call when omitted, so a retry
   * of the same call can never place a second order.
   */
  clientOrderId?: string;
  fundingMode?: string;
  /** Subaccount slot 1-63 of your account (0 / omitted = the main account). */
  subaccountSlot?: number;
  /** Account reference (pxu_...) of a user who connected your app with the trade scope. */
  onBehalfOf?: string;
}

export interface ListOrdersParams {
  /** 1..200, default 50. */
  limit?: number;
  /** One or more of open, partially_filled, filled, cancelled, expired, rejected. */
  status?: OrderListStatus | OrderListStatus[];
  marketId?: string;
  /** Orders created at or after this time (epoch ms). */
  fromMs?: number;
  /** Orders created before this time (epoch ms). */
  toMs?: number;
  /** `next_cursor` of the previous page. */
  cursor?: string;
  subaccountSlot?: number;
  /** A connected user's account reference (pxu_...). */
  onBehalfOf?: string;
}

export type OrderListStatus = "open" | "partially_filled" | "filled" | "cancelled" | "expired" | "rejected";

/** Lower-case status with one spelling per state ("PARTIAL" -> "partially_filled", "canceled" -> "cancelled"). */
export function normalizeOrderStatus(s: unknown): string {
  const k = String(s ?? "").trim().toLowerCase().replace(/^order_status_/, "");
  if (k === "partial" || k === "partially_filled") return "partially_filled";
  if (k === "canceled") return "cancelled";
  return k;
}

const FINAL_STATUSES = new Set(["filled", "cancelled", "expired", "rejected"]);

/** Minimal surface of `PaxWSClient` used to wake a wait early. */
export interface OrderEventSource {
  on(eventType: string, handler: (evt: Record<string, unknown>) => void): unknown;
  off(eventType: string, handler: (evt: Record<string, unknown>) => void): unknown;
}

export interface WaitForFillOptions {
  /** The order's market. Narrows the lookup; pass it whenever you have it. */
  marketId?: string;
  /** "final" (default): filled, cancelled, expired or rejected. "any_fill": also stop at the first partial fill. */
  until?: "final" | "any_fill";
  /** Default 60 000. 0 waits without a limit (use `signal` to stop). */
  timeoutMs?: number;
  /** Default 2 000 ms, or 10 000 ms when `ws` is given (pushes then wake the wait early). */
  pollIntervalMs?: number;
  /**
   * A connected PaxWSClient signed in for private events and subscribed to `user_orders_update`.
   * Its pushes end the wait sooner; the result is always read back over REST.
   */
  ws?: OrderEventSource;
  signal?: AbortSignal;
}

export interface WaitForFillResult {
  order: OrderRow;
  /** Normalized status (see normalizeOrderStatus). */
  status: string;
  filledSize: string;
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
  /** Set when the page is full; pass it back as `cursor`. */
  next_cursor?: string | null;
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
  if (side !== "yes" && side !== "no") throw new Error("side must be 'yes' or 'no' (the outcome)");
  const action = p.action === undefined ? undefined : String(p.action).toLowerCase();
  if (action !== undefined && action !== "buy" && action !== "sell") throw new Error("action must be 'buy' or 'sell'");
  const orderType = p.orderType === undefined ? undefined : String(p.orderType).toLowerCase();
  if (orderType !== undefined && !["limit", "market", "ioc", "fok", "post_only"].includes(orderType)) {
    throw new Error("orderType must be limit, market, ioc, fok or post_only");
  }
  const isMarket = orderType === "market";
  if (isMarket && p.price !== undefined) throw new Error("a market order takes no price (use orderType 'ioc' to bound the fill)");
  if (!isMarket && (p.price === undefined || p.price === null)) throw new Error("price is required unless orderType is 'market'");
  const body: Record<string, unknown> = {
    market_id: p.marketId,
    side,
    size: String(p.size),
    client_order_id: p.clientOrderId ?? newClientOrderId(),
  };
  if (!isMarket) body.price = String(p.price);
  if (action !== undefined) body.action = action;
  if (orderType !== undefined) body.order_type = orderType;
  if (p.fundingMode !== undefined) body.funding_mode = p.fundingMode;
  if (p.subaccountSlot !== undefined) body.subaccount_slot = p.subaccountSlot;
  if (p.onBehalfOf !== undefined) body.on_behalf_of = p.onBehalfOf;
  return body;
}

/** The engine's answer to a placed order. `order_id` identifies it (pass the whole object to waitForFill). */
export interface PlacedOrder {
  ok?: boolean;
  order_id?: string;
  status?: string;
  filled_size?: string | number;
  [k: string]: unknown;
}

/** The order id inside a place() result (or the id itself). */
function placedOrderId(order: unknown): string {
  if (typeof order === "string") return order;
  if (!order || typeof order !== "object") return "";
  const o = order as Record<string, unknown>;
  const nested = (o.order && typeof o.order === "object" ? o.order : {}) as Record<string, unknown>;
  const id = o.order_id ?? o.orderId ?? o.id ?? nested.id ?? nested.order_id;
  return id == null ? "" : String(id);
}

export class OrdersResource extends Resource {
  place(params: PlaceOrderParams, opts?: RequestOptions): APIPromise<PlacedOrder> {
    const body = toWire(params); // built once: client_order_id is stable across retries
    return this._apiPromise<PlacedOrder>(() =>
      this._http.request<Envelope<PlacedOrder>>("POST", "/v1/orders", undefined, body, opts),
    );
  }

  placeBatch(orders: PlaceOrderParams[], opts?: RequestOptions): APIPromise<BatchOrdersResult> {
    const wire = orders.map(toWire);
    return this._apiPromise<BatchOrdersResult>(() =>
      this._http.request<Envelope<BatchOrdersResult>>("POST", "/v1/orders/batch", undefined, { orders: wire }, opts),
    );
  }

  list(params: ListOrdersParams = {}, opts?: RequestOptions): APIPromise<OrderList> {
    const status = Array.isArray(params.status) ? params.status.join(",") : params.status;
    const query: QueryParams = {
      limit: params.limit,
      status,
      market_id: params.marketId,
      from_ms: params.fromMs,
      to_ms: params.toMs,
      cursor: params.cursor,
      subaccount_slot: params.subaccountSlot,
      on_behalf_of: params.onBehalfOf,
    };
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

  /** Cancel an order of a subaccount slot or of a connected user (on_behalf_of). */
  cancelFor(orderId: string, account: { subaccountSlot?: number; onBehalfOf?: string }, opts?: RequestOptions): APIPromise<unknown> {
    const query: QueryParams = { subaccount_slot: account.subaccountSlot, on_behalf_of: account.onBehalfOf };
    return this._apiPromise<unknown>(() =>
      this._http.request<Envelope<unknown>>("DELETE", `/v1/orders/${encodeURIComponent(orderId)}`, query, undefined, opts),
    );
  }

  /**
   * Wait until an order is filled or otherwise final, and return it as read over REST.
   *
   *     const r = await pax.orders.place({ marketId, side: "yes", price: "0.55", size: "10" });
   *     const { status, filledSize } = await pax.orders.waitForFill(r, { marketId, timeoutMs: 30_000 });
   *
   * Accepts an order id or the result of `place()`. Throws PaxWaitTimeoutError (with the last
   * order seen) when `timeoutMs` passes, PaxWaitAbortedError when `signal` aborts. Transient
   * failures (429, 5xx, network errors) are retried at the poll interval; any other error is thrown.
   */
  async waitForFill(order: string | PlacedOrder, o: WaitForFillOptions = {}): Promise<WaitForFillResult> {
    const id = placedOrderId(order);
    if (!id) throw new Error("waitForFill: an order id (or the result of place()) is required");
    const until = o.until ?? "final";
    const intervalMs = Math.max(250, o.pollIntervalMs ?? (o.ws ? 10_000 : 2_000));
    const find = async (): Promise<OrderRow | null> => {
      let cursor: string | undefined;
      for (let page = 0; page < 3; page++) {
        const list = await this.list({ marketId: o.marketId, limit: 200, cursor });
        const hit = (list.orders ?? []).find((x) => String(x.id) === id);
        if (hit) return hit;
        if (!list.next_cursor) return null;
        cursor = list.next_cursor;
      }
      return null;
    };
    const subscribe = o.ws
      ? (wake: () => void) => {
          const h = (evt: Record<string, unknown>) => {
            const d = (evt.data ?? evt.payload ?? evt) as Record<string, unknown>;
            const eid = d.orderId ?? d.order_id ?? evt.orderId ?? evt.order_id;
            if (eid == null || String(eid) === id) wake();
          };
          o.ws!.on("user_orders_update", h);
          return () => { o.ws!.off("user_orders_update", h); };
        }
      : undefined;
    const row = await waitLoop<OrderRow | null>({
      what: `order ${id}`,
      intervalMs,
      timeoutMs: o.timeoutMs ?? 60_000,
      signal: o.signal,
      subscribe,
      read: async () => {
        let hit: OrderRow | null;
        try {
          hit = await find();
        } catch (e) {
          if (isTransientWaitError(e)) return { state: null, done: false };
          throw e;
        }
        if (!hit) return { state: null, done: false };
        const st = normalizeOrderStatus(hit.status);
        const done = FINAL_STATUSES.has(st) || (until === "any_fill" && Number(hit.filled_size) > 0);
        return { state: hit, done };
      },
    });
    const final = row as OrderRow;
    return { order: final, status: normalizeOrderStatus(final.status), filledSize: String(final.filled_size ?? "0") };
  }

  cancelAll(params: { marketId?: string } = {}, opts?: RequestOptions): APIPromise<unknown> {
    const body = params.marketId ? { market_id: params.marketId } : {};
    return this._apiPromise<unknown>(() =>
      this._http.request<Envelope<unknown>>("POST", "/v1/orders/cancel-all", undefined, body, opts),
    );
  }
}
