/**
 * Builder platform resources (v3.5.0).
 *
 *   webhooks      GET/POST /v1/webhooks, GET/PATCH/DELETE /v1/webhooks/{id}, rotate-secret, deliveries,
 *                 replay, test; GET /v1/webhook-events (outbox of your events)
 *   connect       POST /v1/connect/device + /v1/connect/device/token (connect a user from a bot,
 *                 CLI or agent: show a link, poll until the user approves)
 *   traders       GET /v1/traders/{name}, GET /v1/traders/{name}/trades, GET /v1/traders/{name}/positions (public)
 *   data          GET /v1/data/exports + daily CSV.gz files (public)
 *   builderFee    GET/PUT /v1/builders/me/fee, DELETE /fee/pending, fee-earnings, fee-ledger,
 *                 GET /v1/builders/{id}/fee (public), /v1/builder-fee-approvals
 *   priceAlerts   GET/POST /v1/price-alerts, GET/DELETE /v1/price-alerts/{id}
 *   leaderboard   GET /v1/leaderboard, GET /v1/trades/largest (public)
 *   builder       GET /v1/builders/me/tier-progress, /leaderboard-rank
 */

import type { APIPromise } from "../api-promise.js";
import type { QueryParams } from "../http.js";
import type { RequestOptions } from "../request-options.js";
import type { Envelope } from "../types.js";
import { Resource } from "./base.js";
import { isTransientWaitError, waitLoop } from "../wait.js";

type Obj = Record<string, unknown>;
const seg = (s: string) => encodeURIComponent(String(s));

// ─── webhooks ────────────────────────────────────────────────────────────────

/** Event types an endpoint can subscribe to. */
export type WebhookEventType =
  | "trade.filled" | "market.resolved" | "market.created" | "payout.available" | "payout.paid"
  | "auth.token.revoked" | "price.alert.triggered" | "fast_round.resolved"
  | "app.connection.created" | "app.connection.revoked" | "settlement.credited"
  | "deposit.credited" | "deposit.reversed";

export interface CreateWebhookParams {
  /** The app the endpoint belongs to (app_...). */
  appId: string;
  /** https:// URL that receives the deliveries. */
  url: string;
  events: WebhookEventType[] | string[];
  label?: string;
  description?: string;
}

function webhookWire(p: Partial<CreateWebhookParams> & Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p)) {
    if (v === undefined) continue;
    out[k === "appId" ? "app_id" : k] = v;
  }
  return out;
}

export class WebhooksResource extends Resource {
  list(opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("GET", "/v1/webhooks", undefined, undefined, opts));
  }
  /** The response carries the signing secret once; store it. */
  create(params: CreateWebhookParams, opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("POST", "/v1/webhooks", undefined, webhookWire(params as any), opts));
  }
  retrieve(id: string, opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("GET", `/v1/webhooks/${seg(id)}`, undefined, undefined, opts));
  }
  update(id: string, params: Partial<Omit<CreateWebhookParams, "appId">> & Record<string, unknown>, opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("PATCH", `/v1/webhooks/${seg(id)}`, undefined, webhookWire(params), opts));
  }
  disable(id: string, opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("DELETE", `/v1/webhooks/${seg(id)}`, undefined, undefined, opts));
  }
  /** New secret; for 24h both the new and the previous secret sign every delivery. */
  rotateSecret(id: string, opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("POST", `/v1/webhooks/${seg(id)}/rotate-secret`, undefined, {}, opts));
  }
  deliveries(id: string, params: QueryParams = {}, opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("GET", `/v1/webhooks/${seg(id)}/deliveries`, params, undefined, opts));
  }
  replay(id: string, deliveryId: string, opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("POST", `/v1/webhooks/${seg(id)}/deliveries/${seg(deliveryId)}/replay`, undefined, {}, opts));
  }
  /** Send a test delivery (`is_test_event: true`). Default event type test.ping. */
  test(id: string, params: { eventType?: WebhookEventType | "test.ping"; data?: Obj } = {}, opts?: RequestOptions): APIPromise<Obj> {
    const body: Obj = {};
    if (params.eventType) body.event_type = params.eventType;
    if (params.data) body.data = params.data;
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("POST", `/v1/webhooks/${seg(id)}/test`, undefined, body, opts));
  }
  /** Your events as queued for delivery (all endpoints). */
  events(params: QueryParams = {}, opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("GET", "/v1/webhook-events", params, undefined, opts));
  }
}

// ─── connect (device flow) ───────────────────────────────────────────────────

export type ConnectScope = "trade" | "read_positions" | "deposit_address" | string;

export interface DeviceRequest {
  /** Secret: keep it in your app, never show it. */
  device_code: string;
  /** predictasiax.com consent link to show the user (as a link or a QR code). */
  verification_uri_complete: string;
  expires_in: number;
  interval: number;
  scopes: string[];
}

export interface AppConnection {
  connection_id: string;
  app_id: string;
  /** The user's account reference: pass it as onBehalfOf / on_behalf_of. */
  account_ref: string;
  scopes: string[];
  max_notional_usdt: number | null;
  daily_notional_cap: number | null;
  markets_allowlist: string[] | null;
  expires_at?: string | null;
  created_at?: string | null;
  [k: string]: unknown;
}

export type DevicePoll = { status: "pending"; interval?: number } | { status: "connected"; connection: AppConnection };

export interface WaitForConnectionOptions {
  /** Default: the request's expires_in. */
  timeoutMs?: number;
  /** Default: the request's interval (5 s). Polling faster than that is rate limited. */
  intervalMs?: number;
  signal?: AbortSignal;
}

export class ConnectResource extends Resource {
  /** Start a connect request for one of your apps. Show `verification_uri_complete` to the user. */
  startDevice(params: { clientId: string; scope?: ConnectScope | ConnectScope[] }, opts?: RequestOptions): APIPromise<DeviceRequest> {
    const scope = Array.isArray(params.scope) ? params.scope.join(" ") : params.scope;
    const body: Obj = { client_id: params.clientId };
    if (scope) body.scope = scope;
    return this._apiPromise(() => this._http.request<Envelope<DeviceRequest>>("POST", "/v1/connect/device", undefined, body, opts));
  }
  /**
   * Poll once. Resolves `{status:"pending"}` or `{status:"connected", connection}` (returned once).
   * Throws PaxAPIError ACCESS_DENIED (403), DEVICE_REQUEST_EXPIRED (410) or DEVICE_CODE_INVALID (404).
   */
  pollDevice(deviceCode: string, opts?: RequestOptions): APIPromise<DevicePoll> {
    return this._apiPromise(() => this._http.request<Envelope<DevicePoll>>("POST", "/v1/connect/device/token", undefined, { device_code: deviceCode }, opts));
  }
  /**
   * Poll until the user approves (resolves the connection). Throws the API error when the user
   * declines (ACCESS_DENIED) or the request expires (DEVICE_REQUEST_EXPIRED), PaxWaitTimeoutError
   * after timeoutMs. 429 / 5xx / network errors are retried.
   */
  async waitForConnection(req: DeviceRequest | { device_code: string; expires_in?: number; interval?: number }, o: WaitForConnectionOptions = {}): Promise<AppConnection> {
    let last: DevicePoll | null = null;
    const state = await waitLoop<DevicePoll | null>({
      what: "connect request",
      intervalMs: o.intervalMs ?? Math.max(5, Number(req.interval) || 5) * 1000,
      timeoutMs: o.timeoutMs ?? (Number(req.expires_in) || 600) * 1000,
      signal: o.signal,
      read: async () => {
        try {
          last = await this.pollDevice(req.device_code);
        } catch (e) {
          if (!isTransientWaitError(e)) throw e;
        }
        return { state: last, done: !!last && last.status === "connected" };
      },
    });
    return (state as { status: "connected"; connection: AppConnection }).connection;
  }
}

// ─── traders (public) ────────────────────────────────────────────────────────

/** Filters of `traders.trades` / `traders.iterTrades` (v3.5.1). */
export interface TraderTradesFilter {
  /** One market (or fast round) id. */
  market_id?: string;
  /** The trader's side: "yes" or "no". */
  side?: "yes" | "no" | "YES" | "NO";
  /** "taker" or "maker": the trader's side of the match. */
  role?: "taker" | "maker";
  /** Unix ms, inclusive. */
  since_ms?: number;
  /** Unix ms, exclusive. */
  until_ms?: number;
  /** Minimum notional in USDT. */
  min_notional?: number | string;
}
export interface TraderTradesParams extends TraderTradesFilter {
  /** 1-500, default 100. */
  limit?: number;
  /** `next_cursor` of the previous page (same filters). */
  cursor?: string;
}
export interface TraderPositionsParams {
  /** 1-500, default 100. */
  limit?: number;
  offset?: number;
  /** "value" (default), "pnl", "shares" or "recent". */
  sort?: "value" | "pnl" | "shares" | "recent";
}

export class TradersResource extends Resource {
  /** A trader's public profile by public name: stats, most traded market, P&L series. */
  retrieve(name: string, opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("GET", `/v1/traders/${seg(name)}`, undefined, undefined, opts));
  }
  /**
   * One page of that trader's trades, newest first, each with its `role`. `next_cursor` is set
   * while older trades remain: pass it back as `cursor` with the same filters.
   */
  trades(name: string, params: TraderTradesParams = {}, opts?: RequestOptions): APIPromise<Obj> {
    const q: QueryParams = { ...(params as QueryParams) };
    if (params.min_notional !== undefined) q.min_notional = String(params.min_notional);
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("GET", `/v1/traders/${seg(name)}/trades`, q, undefined, opts));
  }
  /** Every trade of that trader, newest first, page by page. */
  async *iterTrades(name: string, filter: TraderTradesFilter & { pageSize?: number } = {}, opts?: RequestOptions): AsyncGenerator<Obj> {
    const { pageSize, ...f } = filter;
    let cursor: string | undefined;
    for (;;) {
      const page = (await this.trades(name, { ...f, limit: pageSize ?? 500, cursor }, opts)) as { trades?: Obj[]; next_cursor?: string | null };
      for (const t of page.trades ?? []) yield t;
      const next = page.next_cursor;
      if (!next) return;
      cursor = next;
    }
  }
  /** That trader's positions valued at the public price: `summary` (all of them) and `positions` (one page). */
  positions(name: string, params: TraderPositionsParams = {}, opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("GET", `/v1/traders/${seg(name)}/positions`, params as QueryParams, undefined, opts));
  }
}

// ─── data exports (public) ───────────────────────────────────────────────────

export interface ExportFile {
  kind: "trades" | "markets";
  date: string;
  path: string;
  rows: number;
  bytes: number;
  sha256: string;
  [k: string]: unknown;
}
export interface ExportManifest {
  description: string;
  columns: { trades: string[]; markets: string[] };
  keep_days: number;
  updated_at: string;
  files: ExportFile[];
}

export class DataResource extends Resource {
  /** The list of daily files (trades of each UTC day, markets at the end of each day). */
  async exports(opts?: { signal?: AbortSignal }): Promise<ExportManifest> {
    const r = await fetch(this._http.baseUrl + "/v1/data/exports", { signal: opts?.signal, headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error(`GET /v1/data/exports -> HTTP ${r.status}`);
    return (await r.json()) as ExportManifest;
  }
  /** One day's file, gzip-compressed CSV bytes. Check it against the manifest's sha256 if you need to. */
  async download(kind: "trades" | "markets", date: string, opts?: { signal?: AbortSignal }): Promise<Uint8Array> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("date must be YYYY-MM-DD");
    const r = await fetch(`${this._http.baseUrl}/v1/data/exports/${kind}/${date}.csv.gz`, { signal: opts?.signal });
    if (!r.ok) throw new Error(`GET /v1/data/exports/${kind}/${date}.csv.gz -> HTTP ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
  }
}

// ─── builder fee ─────────────────────────────────────────────────────────────

export class BuilderFeeResource extends Resource {
  /** Your current rate, a scheduled change, when you can change it next, and the limits. */
  retrieve(opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("GET", "/v1/builders/me/fee", undefined, undefined, opts));
  }
  /** Any builder's public rate. */
  retrieveFor(builderId: string, opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("GET", `/v1/builders/${seg(builderId)}/fee`, undefined, undefined, opts));
  }
  /** Schedule a new rate (takes effect after the notice period). */
  schedule(params: { takerBps: number; makerBps: number }, opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("PUT", "/v1/builders/me/fee", undefined, { taker_bps: params.takerBps, maker_bps: params.makerBps }, opts));
  }
  cancelPending(opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("DELETE", "/v1/builders/me/fee/pending", undefined, undefined, opts));
  }
  /** Fee income by UTC day (days 1-90, default 30) and the lifetime total. */
  earnings(params: { days?: number } = {}, opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("GET", "/v1/builders/me/fee-earnings", params as QueryParams, undefined, opts));
  }
  ledger(params: { fromMs?: number; toMs?: number } = {}, opts?: RequestOptions): APIPromise<Obj> {
    const q: QueryParams = {};
    if (params.fromMs !== undefined) q.from_ms = params.fromMs;
    if (params.toMs !== undefined) q.to_ms = params.toMs;
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("GET", "/v1/builders/me/fee-ledger", q, undefined, opts));
  }
  /** Approvals THIS account gave to builders (an account pays a builder fee only after approving it). */
  approvals(opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("GET", "/v1/builder-fee-approvals", undefined, undefined, opts));
  }
  approve(params: { builderId: string; maxTakerBps: number; maxMakerBps: number }, opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("POST", "/v1/builder-fee-approvals", undefined,
      { builder_id: params.builderId, max_taker_bps: params.maxTakerBps, max_maker_bps: params.maxMakerBps }, opts));
  }
  revokeApproval(builderId: string, opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("DELETE", `/v1/builder-fee-approvals/${seg(builderId)}`, undefined, undefined, opts));
  }
}

// ─── price alerts ────────────────────────────────────────────────────────────

export interface CreatePriceAlertParams {
  marketId: string;
  /** "yes" (default), "no", or an outcome index on a market with 3+ outcomes. */
  outcome?: "yes" | "no" | number;
  condition: "above" | "below";
  /** 0 < price < 1, at most 4 decimals. */
  price: string | number;
  label?: string;
}

export class PriceAlertsResource extends Resource {
  list(params: { status?: "active" | "triggered" | "cancelled" | "expired"; marketId?: string; limit?: number } = {}, opts?: RequestOptions): APIPromise<Obj> {
    const q: QueryParams = {};
    if (params.status) q.status = params.status;
    if (params.marketId) q.market_id = params.marketId;
    if (params.limit !== undefined) q.limit = params.limit;
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("GET", "/v1/price-alerts", q, undefined, opts));
  }
  /** One-shot: fires a price.alert.triggered webhook event the first time the condition holds. */
  create(params: CreatePriceAlertParams, opts?: RequestOptions): APIPromise<Obj> {
    const body: Obj = { market_id: params.marketId, condition: params.condition, price: String(params.price) };
    if (params.outcome !== undefined) body.outcome = params.outcome;
    if (params.label !== undefined) body.label = params.label;
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("POST", "/v1/price-alerts", undefined, body, opts));
  }
  retrieve(id: string, opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("GET", `/v1/price-alerts/${seg(id)}`, undefined, undefined, opts));
  }
  cancel(id: string, opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("DELETE", `/v1/price-alerts/${seg(id)}`, undefined, undefined, opts));
  }
}

// ─── leaderboard (public) + builder standing ─────────────────────────────────

export class LeaderboardResource extends Resource {
  /** window all|today|weekly|monthly, dimension pnl|volume|accuracy|activity. */
  traders(params: { window?: string; dimension?: string; category?: string; limit?: number; offset?: number } = {}, opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("GET", "/v1/leaderboard", params as QueryParams, undefined, opts));
  }
  largestTrades(params: { window?: string; limit?: number } = {}, opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("GET", "/v1/trades/largest", params as QueryParams, undefined, opts));
  }
}

export class BuilderResource extends Resource {
  me(opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("GET", "/v1/builders/me", undefined, undefined, opts));
  }
  /** Current tier, 30d volume, next tier and the ladder (tiers move automatically with volume). */
  tierProgress(opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("GET", "/v1/builders/me/tier-progress", undefined, undefined, opts));
  }
  leaderboardRank(opts?: RequestOptions): APIPromise<Obj> {
    return this._apiPromise(() => this._http.request<Envelope<Obj>>("GET", "/v1/builders/me/leaderboard-rank", undefined, undefined, opts));
  }
}
