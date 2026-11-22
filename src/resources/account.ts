/**
 * Account resource (scope portfolio:read).
 *
 *   GET /v1/balance      balance()
 *   GET /v1/portfolio    portfolio()   positions + balances
 *   GET /v1/positions    positions()
 */

import type { APIPromise } from "../api-promise.js";
import type { RequestOptions } from "../request-options.js";
import type { Envelope } from "../types.js";
import { Resource } from "./base.js";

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

  positions(opts?: RequestOptions): APIPromise<unknown> {
    return this._apiPromise<unknown>(() =>
      this._http.request<Envelope<unknown>>("GET", "/v1/positions", undefined, undefined, opts),
    );
  }
}
