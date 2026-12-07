/**
 * PaxClient — top-level entry point for https://api.predictasiax.com.
 *
 * Credentials (pick one; none is fine for public endpoints):
 *   - `apiKey: "sk_live_..."`                     → Authorization: Bearer sk_live_...
 *   - `apiKey: "sk_live_...", keyId: "api_..."`   → HMAC request signing (PAX-* headers)
 *   - `bearerToken: "..."`                        → session / OAuth token
 *
 * @example
 *     import { PaxClient } from "@predictasiax/api";
 *
 *     const pub = new PaxClient();
 *     const check = await pub.audit.verify(1866215);      // offline audit checks
 *
 *     const pax = new PaxClient({ apiKey: "sk_live_...", keyId: "api_..." });
 *     await pax.account.balance();
 *     await pax.orders.place({ marketId: "hadjar-f1-2026", side: "yes", price: "0.05", size: "10" });
 */

import { HttpClient, type HttpClientOptions, VERSION as HTTP_VERSION } from "./http.js";
import { APIPromise } from "./api-promise.js";
import { AccountResource } from "./resources/account.js";
import { AuditResource } from "./resources/audit.js";
import { FeesResource } from "./resources/fees.js";
import { GrantsResource } from "./resources/grants.js";
import { MarketsResource } from "./resources/markets.js";
import { OrdersResource } from "./resources/orders.js";
import { ApplyResource, SandboxKeysResource, SandboxResource } from "./resources/sandbox.js";
import { SettleResource } from "./resources/settle.js";
import { TemplatesResource } from "./resources/templates.js";
import {
  BuilderFeeResource, BuilderResource, ConnectResource, DataResource, LeaderboardResource,
  PriceAlertsResource, TradersResource, WebhooksResource,
} from "./resources/platform.js";
import type { QueryParams } from "./http.js";
import type { RequestOptions } from "./request-options.js";
import type { Envelope, HealthStatus } from "./types.js";

export const VERSION = HTTP_VERSION;
export type PaxClientOptions = HttpClientOptions;

export class PaxClient {
  private readonly _http: HttpClient;

  readonly markets: MarketsResource;
  readonly templates: TemplatesResource;
  readonly orders: OrdersResource;
  readonly account: AccountResource;
  readonly sandbox: SandboxResource;         // legacy namespace, kept for import compat
  readonly sandboxKeys: SandboxKeysResource; // POST /v1/sandbox-keys
  readonly apply: ApplyResource;             // POST /v1/apply + GET /v1/apply/{code}
  readonly grants: GrantsResource;
  readonly fees: FeesResource;               // v2.1+: GET /v1/fees/estimate
  readonly audit: AuditResource;             // v2.2+: public Merkle chain verifier (no-auth)
  readonly settle: SettleResource;           // v2.4+: claim accrued fee revenue
  readonly webhooks: WebhooksResource;       // v3.5+: endpoints, deliveries, test, rotate
  readonly connect: ConnectResource;         // v3.5+: device flow (bots, CLIs, agents)
  readonly traders: TradersResource;         // v3.5+: public trader profiles
  readonly data: DataResource;               // v3.5+: daily public CSV exports
  readonly builderFee: BuilderFeeResource;   // v3.5+: your fee, earnings, approvals
  readonly priceAlerts: PriceAlertsResource; // v3.5+: one-shot alerts -> webhooks
  readonly leaderboard: LeaderboardResource; // v3.5+: public leaderboard, largest trades
  readonly builder: BuilderResource;         // v3.5+: tier progress, leaderboard rank

  constructor(opts: PaxClientOptions = {}) {
    this._http = new HttpClient(opts);
    this.markets = new MarketsResource(this._http);
    this.templates = new TemplatesResource(this._http);
    this.orders = new OrdersResource(this._http);
    this.account = new AccountResource(this._http);
    this.sandbox = new SandboxResource(this._http);
    this.sandboxKeys = new SandboxKeysResource(this._http);
    this.apply = new ApplyResource(this._http);
    this.grants = new GrantsResource(this._http);
    this.fees = new FeesResource(this._http);
    this.audit = new AuditResource(this._http);
    this.settle = new SettleResource(this._http);
    this.webhooks = new WebhooksResource(this._http);
    this.connect = new ConnectResource(this._http);
    this.traders = new TradersResource(this._http);
    this.data = new DataResource(this._http);
    this.builderFee = new BuilderFeeResource(this._http);
    this.priceAlerts = new PriceAlertsResource(this._http);
    this.leaderboard = new LeaderboardResource(this._http);
    this.builder = new BuilderResource(this._http);
  }

  /**
   * Any endpoint of the API reference, with the client's auth, retries and idempotency.
   * Resolves the envelope's `data`.
   *
   * @example
   *     await pax.request("GET", "/v1/markets/movers", { query: { window: "24h" } });
   */
  request<T = unknown>(method: string, path: string, o: { query?: QueryParams; body?: unknown } = {}, opts?: RequestOptions): APIPromise<T> {
    return new APIPromise<T>(async () => {
      const raw = await this._http.request<Envelope<T>>(method.toUpperCase(), path, o.query, o.body, opts);
      const data = (raw.body?.data ?? raw.body) as T;
      return { data, response: raw.response };
    });
  }

  get baseUrl(): string { return this._http.baseUrl; }
  get userAgent(): string { return this._http.userAgent; }
  get authMode(): string { return this._http.authMode; }

  /** GET /v1/health — top-level, not paginated, always safe. */
  health(opts?: RequestOptions): APIPromise<HealthStatus> {
    return new APIPromise<HealthStatus>(async () => {
      const raw = await this._http.request<Envelope<HealthStatus>>(
        "GET", "/v1/health", undefined, undefined, opts,
      );
      const data = (raw.body?.data ?? raw.body) as HealthStatus;
      return { data, response: raw.response };
    });
  }
}
