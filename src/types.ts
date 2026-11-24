/**
 * Domain types returned by the PAX Trader Track API.
 *
 * All monetary and price fields are `string` — decimals preserved exactly,
 * never rounded through JS `number`. Convert with a bigdecimal library
 * (decimal.js / big.js) before arithmetic if precision matters.
 *
 * All timestamps ending in `_at_ms` are Unix epoch milliseconds.
 */

export type Env = "production" | "prod" | "live" | "sandbox" | "test";

// ── Envelope ────────────────────────────────────────────────────────────────
export interface ResponseMeta {
  request_id?: string;
  server_time_ms?: number;
  [k: string]: unknown;
}

export interface Envelope<T = unknown> {
  ok: boolean;
  data: T;
  meta?: ResponseMeta;
}

export interface ListEnvelope<T = unknown> {
  ok: boolean;
  data: T[];
  next_cursor?: string | null;
  has_more?: boolean;
  meta?: ResponseMeta;
}

// ── Money / decimals ────────────────────────────────────────────────────────
/** Decimal string, e.g. "0.5623". Never lossy `number`. */
export type Decimal = string;

// ── Markets ─────────────────────────────────────────────────────────────────
export type MarketStatus = "open" | "closed" | "settled" | "cancelled" | "paused";
export type MarketType = "binary" | "multi" | "scalar" | "fast";
export type Category = "crypto" | "sports" | "politics" | "entertainment" | "esports" | "other" | string;

export interface Outcome {
  id: string;
  name: string;
  price?: Decimal;
  last_traded_price?: Decimal;
  volume?: Decimal;
  probability?: Decimal;
}

export interface Market {
  id: string;
  slug?: string;
  title: string;
  description?: string;
  category: Category;
  market_type: MarketType;
  status: MarketStatus;
  outcomes: Outcome[];
  volume?: Decimal;
  liquidity?: Decimal;
  open_at_ms?: number;
  close_at_ms?: number;
  settle_at_ms?: number;
  settled_at_ms?: number | null;
  winning_outcome_id?: string | null;
  template_id?: string;
  round_duration_sec?: number;
  image_url?: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
}

// ── Templates ───────────────────────────────────────────────────────────────
export interface MarketTemplate {
  id: string;
  name: string;
  category: Category;
  market_type: MarketType;
  description?: string;
  params_schema: Record<string, unknown>;
  display_defaults?: Record<string, unknown>;
  round_duration_sec?: number | null;
  active: boolean;
  created_at_ms?: number;
}

// ── Candles ─────────────────────────────────────────────────────────────────
export type CandleInterval = "1m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d";

export interface Candle {
  t_ms: number;
  open: Decimal;
  high: Decimal;
  low: Decimal;
  close: Decimal;
  volume?: Decimal;
}

// ── Orderbook ───────────────────────────────────────────────────────────────
export interface OrderbookLevel {
  price: Decimal;
  size: Decimal;
}

export interface Orderbook {
  market_id: string;
  outcome_id: string;
  bids: OrderbookLevel[];
  asks: OrderbookLevel[];
  ts_ms: number;
  sequence?: number;
}

// ── Trades ──────────────────────────────────────────────────────────────────
export type Side = "buy" | "sell";

export interface Trade {
  id: string;
  market_id: string;
  outcome_id: string;
  side: Side;
  price: Decimal;
  size: Decimal;
  ts_ms: number;
  taker?: boolean;
  fee?: Decimal;
  order_id?: string;
}

// ── Orders ──────────────────────────────────────────────────────────────────
export type OrderType = "market" | "limit";
export type OrderStatus = "open" | "filled" | "partial" | "cancelled" | "rejected" | "expired";
export type TimeInForce = "GTC" | "IOC" | "FOK";

export interface Order {
  id: string;
  client_order_id?: string | null;
  market_id: string;
  outcome_id: string;
  side: Side;
  order_type: OrderType;
  size: Decimal;
  price?: Decimal;
  filled_size: Decimal;
  remaining_size: Decimal;
  status: OrderStatus;
  time_in_force?: TimeInForce;
  avg_fill_price?: Decimal;
  fee?: Decimal;
  created_at_ms: number;
  updated_at_ms: number;
}

// ── Account ─────────────────────────────────────────────────────────────────
export interface AccountBalance {
  asset: string;
  free: Decimal;
  reserved: Decimal;
  total?: Decimal;
}

export interface Account {
  id: string;
  balances: AccountBalance[];
  balance_free?: Decimal;
  balance_reserved?: Decimal;
  asset?: string;
  mode?: "cash" | "web3" | string;
  created_at_ms?: number;
}

export interface Position {
  market_id: string;
  outcome_id: string;
  size: Decimal;
  avg_price: Decimal;
  realised_pnl?: Decimal;
  unrealised_pnl?: Decimal;
  updated_at_ms: number;
}

// ── Keys ────────────────────────────────────────────────────────────────────
export type KeyScope = "read" | "trade" | "manage" | string;

export interface ApiKey {
  id: string;
  name?: string;
  key_prefix?: string;
  scopes: KeyScope[];
  created_at_ms: number;
  last_used_at_ms?: number | null;
  revoked_at_ms?: number | null;
  /** Only present on POST /keys create response (never listed again). */
  secret?: string;
}

// ── Sandbox self-serve mint + Builder applications ─────────────────────────
export type Tier =
  | "self_serve"
  | "verified"
  | "trade_capped"
  | "trade_full"
  | "genesis"
  | "partner";

export interface TierLimits {
  max_order_usdt: number;
  daily_notional_usdt: number;
}

/** Response body of POST /v1/sandbox-keys. `api_key` shown ONCE. */
export interface SandboxKeyResult {
  ok: true;
  key_id: number;
  key_prefix: string;
  api_key: string;               // sk_live_... — SAVE IMMEDIATELY, never returned again
  user_id: string;
  org_name: string;
  tier: Tier;                    // "self_serve" on this endpoint
  expires_at: string;            // ISO 8601
  expires_at_ms?: number;
  limits: TierLimits;
  docs?: string;
}

/**
 * Response body of POST /v1/apply. For auto-approve tracks (self_serve, rfb-*,
 * etc.), `api_key` is populated and shown ONCE. For review tracks (genesis,
 * institutional), `api_key` is null and a human review is scheduled.
 */
export interface ApplicationResult {
  ok: true;
  application_code: string;
  track: string;
  /** "approved" is what POST /v1/apply returns today (self-serve intake has no review queue). */
  status: "approved" | "auto_approved" | "pending_review";
  auto_provisioned: boolean;
  /** Present only when auto_provisioned=true — returned ONCE, save it immediately. */
  api_key?: string;
  key_prefix?: string;
  builder_id?: string;
  app_id?: string;
  api_key_id?: string;
  client_id?: string;
  user_id?: string;
  /** Tier of the issued key and the caps it enforces (USDT, decimal strings). */
  tier?: string;
  caps?: { max_order_usdt: string; daily_notional_usdt: string };
  next_step?: string;
  portal_url?: string;
  notice?: string;
}

/** Response body of GET /v1/apply/{code} — status lookup. */
export interface ApplicationStatus {
  ok: true;
  application_code: string;
  track: string;
  status: "approved" | "auto_approved" | "pending_review" | "rejected";
  auto_provisioned: boolean;
  reviewed_at?: string | null;
  reviewer_note?: string | null;
}

// ── Health ──────────────────────────────────────────────────────────────────
export interface HealthStatus {
  status: "ok" | "degraded" | "read_only" | string;
  version?: string;
  region?: string;
  time_ms: number;
}

// ── Grants (Builder Program) ────────────────────────────────────────────────
export type GrantTier = "hackathon" | "builder" | "partner";
export type GrantPhase = "pre_cliff" | "vesting" | "fully_vested" | "cancelled" | "migrated";

/**
 * Live vesting calculation for a grant — computed server-side at read time,
 * never cached. Numeric fields are decimal strings.
 */
export interface GrantVesting {
  unlocked: Decimal;         // cumulative unlocked ceiling now
  claimable: Decimal;        // unlocked - already_claimed
  phase: GrantPhase;
  percent_unlocked: number;  // 0..1
  next_unlock_ms: number | null;
}

export interface TokenGrant {
  id: string;                     // grant_<base62-12>
  user_id: string;
  tier: GrantTier;
  amount_pax: Decimal;
  granted_at_ms: number;
  cliff_ends_at_ms: number;
  vest_ends_at_ms: number;
  claimed_amount: Decimal;
  milestones_completed: number;   // 0..1
  cancelled_at_ms: number | null;
  cancellation_reason: string | null;
  application_url: string | null;
  metadata: Record<string, unknown>;
  on_chain_contract_address: string | null;
  on_chain_migrated_at_ms: number | null;
  vesting?: GrantVesting;         // hydrated by server on GET
}

export interface GrantClaimResult {
  claimed_now: Decimal;
  cumulative_claimed: Decimal;
  unlocked_ceiling: Decimal;
  status: "ok" | "no_op";
}

export type GrantEventType =
  | "created"
  | "claimed"
  | "milestone_advanced"
  | "cancelled"
  | "migrated_on_chain"
  | "paused"
  | "resumed";

export interface GrantEvent {
  id: number;
  grant_id: string;
  event_type: GrantEventType;
  amount_pax: Decimal | null;
  actor: string;
  reason: string | null;
  metadata: Record<string, unknown>;
  ts_ms: number;
}
