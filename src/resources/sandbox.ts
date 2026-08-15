/**
 * Sandbox resource — test-USDT faucet, state reset, forced settlement.
 *
 * These endpoints return 404 SANDBOX_ONLY on production. Use only against
 * `env: "sandbox"`.
 *
 *   POST /v1/sandbox/faucet       faucet()
 *   POST /v1/sandbox/reset        reset()
 *   POST /v1/sandbox/mock-oracle  mockOracle()
 */

import type { APIPromise } from "../api-promise.js";
import type { RequestOptions } from "../request-options.js";
import type { Envelope, FaucetResult, MockOracleResult, ResetResult } from "../types.js";
import { Resource } from "./base.js";

export interface MockOracleParams {
  marketId: string;
  winningOutcomeId: string;
}

export class SandboxResource extends Resource {
  faucet(opts?: RequestOptions): APIPromise<FaucetResult> {
    return this._apiPromise<FaucetResult>(() =>
      this._http.request<Envelope<FaucetResult>>("POST", "/v1/sandbox/faucet", undefined, undefined, opts),
    );
  }

  reset(opts?: RequestOptions): APIPromise<ResetResult> {
    return this._apiPromise<ResetResult>(() =>
      this._http.request<Envelope<ResetResult>>("POST", "/v1/sandbox/reset", undefined, undefined, opts),
    );
  }

  mockOracle(params: MockOracleParams, opts?: RequestOptions): APIPromise<MockOracleResult> {
    const body = {
      market_id: params.marketId,
      winning_outcome_id: params.winningOutcomeId,
    };
    return this._apiPromise<MockOracleResult>(() =>
      this._http.request<Envelope<MockOracleResult>>(
        "POST",
        "/v1/sandbox/mock-oracle",
        undefined,
        body,
        opts,
      ),
    );
  }
}
