/**
 * Account resource (scope portfolio:read).
 *
 *   GET /v1/balance      balance()
 *   GET /v1/portfolio    portfolio()   positions + balances
 *   GET /v1/positions    positions()
 *   POST /v1/ws/token    wsToken()     single-use WebSocket sign-in token (scope orders:read)
 */

import type { APIPromise } from "../api-promise.js";
import type { RequestOptions } from "../request-options.js";
import type { Envelope } from "../types.js";
import { Resource } from "./base.js";

export interface WsTokenResponse {
  token: string;
  expires_in: number;
  expires_at_ms: number;
}

export class AccountResource extends Resource {
  balance(opts?: RequestOptions): APIPromise<unknown> {
    return this._apiPromise<unknown>(() =>
      this._http.request<Envelope<unknown>>("GET", "/v1/balance", undefined, undefined, opts),
    );
  }

  /** @deprecated Use balance(). Kept as an alias. */
  retrieve(opts?: RequestOptions): APIPromise<unknown> {
    return this.balance(opts);
  }

  portfolio(opts?: RequestOptions): APIPromise<unknown> {
    return this._apiPromise<unknown>(() =>
      this._http.request<Envelope<unknown>>("GET", "/v1/portfolio", undefined, undefined, opts),
    );
  }

  /**
   * Single-use WebSocket sign-in token, valid 15 minutes. Send it as
   * `{"method":"AUTH","token":...}` on wss://predictasiax.com/ws; the socket is then
   * bound to this credential's account and receives its order events. Works with
   * every credential type (API key, HMAC key, OAuth). PaxWSClient's `tokenProvider`
   * calls this on every (re)connect.
   */
  wsToken(opts?: RequestOptions): APIPromise<WsTokenResponse> {
    return this._apiPromise<WsTokenResponse>(() =>
      this._http.request<Envelope<WsTokenResponse>>("POST", "/v1/ws/token", {}, undefined, opts),
    );
  }

  positions(opts?: RequestOptions): APIPromise<unknown> {
    return this._apiPromise<unknown>(() =>
      this._http.request<Envelope<unknown>>("GET", "/v1/positions", undefined, undefined, opts),
    );
  }
}
