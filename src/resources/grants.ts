/**
 * Grants resource — Builder Program token grants (PAX-denominated) with
 * cliff + linear vest. Callers use `pax.grants` to view their grants and
 * claim vested tokens into their custody balance.
 *
 * @example
 *     for (const g of await pax.grants.list()) {
 *       console.log(g.id, g.vesting?.claimable, "PAX claimable");
 *     }
 *     const result = await pax.grants.claim("grant_abc");
 *     console.log("credited", result.claimed_now);
 */

import type { APIPromise } from "../api-promise.js";
import type { RequestOptions } from "../request-options.js";
import type { Envelope, GrantClaimResult, GrantEvent, TokenGrant } from "../types.js";
import type { RawResponse } from "../http.js";
import { Resource } from "./base.js";

export class GrantsResource extends Resource {
  /** List every grant the authenticated user has, oldest last. */
  list(opts?: RequestOptions): APIPromise<TokenGrant[]> {
    return this._apiPromise<TokenGrant[]>(
      () => this._http.request<Envelope<TokenGrant[]>>("GET", "/v1/grants", undefined, undefined, opts),
    );
  }

  /** Get a single grant + live vesting calculation. */
  retrieve(id: string, opts?: RequestOptions): APIPromise<TokenGrant> {
    return this._apiPromise<TokenGrant>(
      () => this._http.request<Envelope<TokenGrant>>(
        "GET", `/v1/grants/${encodeURIComponent(id)}`, undefined, undefined, opts,
      ),
    );
  }

  /** Fetch the audit trail for a grant (append-only). */
  events(id: string, opts?: RequestOptions): APIPromise<GrantEvent[]> {
    return this._apiPromise<GrantEvent[]>(
      () => this._http.request<Envelope<GrantEvent[]>>(
        "GET", `/v1/grants/${encodeURIComponent(id)}/events`, undefined, undefined, opts,
      ),
    );
  }

  /**
   * Claim the vested-but-unclaimed amount into your custody balance.
   * Idempotent — the SDK auto-attaches an Idempotency-Key, so retrying a
   * timed-out claim never double-credits.
   *
   * Returns `{ status: "no_op" }` if nothing new has vested since the last
   * claim.
   */
  claim(id: string, opts?: RequestOptions): APIPromise<GrantClaimResult> {
    return this._apiPromise<GrantClaimResult>(
      () => this._http.request<Envelope<GrantClaimResult>>(
        "POST", `/v1/grants/${encodeURIComponent(id)}/claim`, undefined, {}, opts,
      ) as Promise<RawResponse<Envelope<GrantClaimResult>>>,
    );
  }
}
