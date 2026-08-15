/**
 * Keys resource — programmatic API-key management.
 *
 *   POST   /v1/keys           create()
 *   GET    /v1/keys           list()
 *   DELETE /v1/keys/{id}      revoke()
 *
 * `secret` is returned only on `create()` and is never shown again — store
 * it securely at that moment.
 */

import type { APIPromise } from "../api-promise.js";
import type { RequestOptions } from "../request-options.js";
import type { ApiKey, Envelope, KeyScope } from "../types.js";
import { Resource } from "./base.js";

export interface CreateKeyParams {
  name?: string;
  scopes?: KeyScope[];
}

export class KeysResource extends Resource {
  create(params: CreateKeyParams = {}, opts?: RequestOptions): APIPromise<ApiKey> {
    const body = {
      name: params.name ?? "default",
      scopes: params.scopes ?? ["read"],
    };
    return this._apiPromise<ApiKey>(() =>
      this._http.request<Envelope<ApiKey>>("POST", "/v1/keys", undefined, body, opts),
    );
  }

  list(opts?: RequestOptions): APIPromise<ApiKey[]> {
    return this._apiPromise<ApiKey[]>(() =>
      this._http.request<Envelope<ApiKey[]>>("GET", "/v1/keys", undefined, undefined, opts),
    );
  }

  revoke(keyId: string, opts?: RequestOptions): APIPromise<{ revoked: boolean }> {
    return this._apiPromise<{ revoked: boolean }>(() =>
      this._http.request<Envelope<{ revoked: boolean }>>(
        "DELETE",
        `/v1/keys/${encodeURIComponent(keyId)}`,
        undefined,
        undefined,
        opts,
      ),
    );
  }
}
