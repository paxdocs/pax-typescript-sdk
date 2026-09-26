/**
 * Fees resource — pre-trade 5-actor split estimator.
 *
 *   GET /v1/fees/estimate                   estimate()
 *
 * v2.1+ — Exposes the 5-actor split before order placement (matches the 
 * block on post-trade responses (same 5-actor `splits` + `attribution` +
 * `breakdown` + `ledger_preview`). Powered server-side by `lib/fiveActorFees`
 * so env-tunable bps flow through automatically without SDK bumps.
 */

import type { APIPromise } from "../api-promise.js";
import type { RequestOptions } from "../request-options.js";
import type { Decimal, Envelope } from "../types.js";
import { Resource } from "./base.js";

export interface FeeEstimateParams {
  marketId?: string;
  side?: "YES" | "NO";
  action?: "BUY" | "SELL";
  size: Decimal | number;
  price: Decimal | number;
  /** VIP discount, 0..0.55 (0 = no discount). */
  vipDiscount?: number;
  /** Sharp multiplier, 1..1.5 (1 = neutral). */
  sharpMultiplier?: number;
  isMintTaker?: boolean;
  isAmmMaker?: boolean;
  /** Override actors for "what if" scenarios. Defaults to caller's key + env. */
  acquisitionBuilderId?: string;
  executionBuilderId?: string;
  operatorId?: string;
  marketCreatorId?: string;
}

export interface FeeEstimate {
  input: Record<string, unknown>;
  fee: {
    taker_fee_bps: number;
    effective_bps: number;
    taker_fee_total: number;
    maker_rebate: number;
    platform_take: number;
    splits: {
      acquisition_builder: number;
      execution_builder: number;
      operator: number;
      market_creator: number;
      lp: number;
      platform_net: number;
    };
    attribution: {
      acquisition_builder_id: string | null;
      execution_builder_id: string | null;
      operator_id: string | null;
      market_creator_id: string | null;
      unfilled_roles: string[];
    };
    breakdown: {
      notional: number;
      taker_fee_bps: number;
      effective_bps: number;
      vip_discount: number;
      sharp_multiplier: number;
    };
    ledger_preview: Array<Record<string, unknown>>;
    disclosure_version: string;
  };
  note: string;
}

export class FeesResource extends Resource {
  estimate(params: FeeEstimateParams, opts?: RequestOptions): APIPromise<FeeEstimate> {
    const query: Record<string, string> = {
      size: String(params.size),
      price: String(params.price),
    };
    if (params.marketId)              query.market_id = params.marketId;
    if (params.side)                  query.side = params.side;
    if (params.action)                query.action = params.action;
    if (params.vipDiscount != null)   query.vip_discount = String(params.vipDiscount);
    if (params.sharpMultiplier != null) query.sharp_multiplier = String(params.sharpMultiplier);
    if (params.isMintTaker)           query.is_mint_taker = "1";
    if (params.isAmmMaker)            query.is_amm_maker = "1";
    if (params.acquisitionBuilderId)  query.acquisition_builder_id = params.acquisitionBuilderId;
    if (params.executionBuilderId)    query.execution_builder_id   = params.executionBuilderId;
    if (params.operatorId)            query.operator_id            = params.operatorId;
    if (params.marketCreatorId)       query.market_creator_id      = params.marketCreatorId;
    return this._apiPromise<FeeEstimate>(() =>
      this._http.request<Envelope<FeeEstimate>>("GET", "/v1/fees/estimate", query, undefined, opts),
    );
  }
}
