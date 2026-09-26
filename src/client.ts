/**
 * PaxClient — top-level entry point.
 *
 * Auth modes (auto-detected from constructor):
 *   1. HMAC     — pass `apiKey` + `secret` + `passphrase`. Every request
 *                 signed with 5 POLY_* headers. Use for high-security trading.
 *   2. API Key  — pass only `apiKey`. Sent via `X-Api-Key` header.
 *   3. Bearer   — pass `bearerToken`. Session-based, browser/mobile.
 *
 * Resources hang off the client, e.g. `pax.markets.list()`, following
 * the Stripe/OpenAI/Anthropic convention.
 *
 * @example
 *     import { PaxClient } from "@predictasiax/api";
 *
 *     // Mint an anonymous sandbox key first (30 sec, no email):
 *     //   curl -X POST https://api.predictasiax.com/v1/sandbox-keys \
 *     //        -H 'Content-Type: application/json' -d '{"org_name":"my-app"}'
 *     //   → { api_key: "sk_live_...", tier: "self_serve", ... }
 *     const pax = new PaxClient({ apiKey: "sk_live_..." });
 *     const account = await pax.account.retrieve();
 *
 *     for await (const market of pax.markets.list({ category: "crypto" })) {
 *       console.log(market.id, market.title);
 *     }
 *
 *     const { data, response, requestId } =
 *       await pax.orders.place({
 *         marketId: "m_abc", outcomeId: "yes",
 *         side: "buy", orderType: "market", size: "10",
 *       }, { idempotencyKey: "ord_1" }).withResponse();
 */

import { HttpClient, type HttpClientOptions, VERSION as HTTP_VERSION } from "./http.js";
import { APIPromise } from "./api-promise.js";
import { AccountResource } from "./resources/account.js";
import { AuditResource } from "./resources/audit.js";
import { FeesResource } from "./resources/fees.js";
import { GrantsResource } from "./resources/grants.js";
import { KeysResource } from "./resources/keys.js";
import { MarketsResource } from "./resources/markets.js";
import { OrdersResource } from "./resources/orders.js";
import { ApplyResource, SandboxKeysResource, SandboxResource } from "./resources/sandbox.js";
import { SettleResource } from "./resources/settle.js";
import { TemplatesResource } from "./resources/templates.js";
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
  readonly keys: KeysResource;
  readonly sandbox: SandboxResource;         // legacy namespace, kept for import compat
  readonly sandboxKeys: SandboxKeysResource; // POST /v1/sandbox-keys
  readonly apply: ApplyResource;             // POST /v1/apply + GET /v1/apply/{code}
  readonly grants: GrantsResource;
  readonly fees: FeesResource;               // v2.1+: GET /v1/fees/estimate
  readonly audit: AuditResource;             // v2.2+: public Merkle chain verifier (no-auth)
  readonly settle: SettleResource;           // v2.4+: claim accrued fee revenue

  constructor(opts: PaxClientOptions) {
    this._http = new HttpClient(opts);
    this.markets = new MarketsResource(this._http);
    this.templates = new TemplatesResource(this._http);
    this.orders = new OrdersResource(this._http);
    this.account = new AccountResource(this._http);
    this.keys = new KeysResource(this._http);
    this.sandbox = new SandboxResource(this._http);
    this.sandboxKeys = new SandboxKeysResource(this._http);
    this.apply = new ApplyResource(this._http);
    this.grants = new GrantsResource(this._http);
    this.fees = new FeesResource(this._http);
    this.audit = new AuditResource(this._http);
    this.settle = new SettleResource(this._http);
  }

  get baseUrl(): string { return this._http.baseUrl; }
  get userAgent(): string { return this._http.userAgent; }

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
