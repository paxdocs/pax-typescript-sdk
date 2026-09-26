/**
 * @predictasiax/api — Official TypeScript SDK for the PredictAsiaX Trader Track API.
 *
 * Web3-native prediction market REST + WebSocket client.
 * HMAC 5-header signing (30-second timestamp skew, base64 signature, timestamp+method+path+body message).
 *
 * Docs: https://docs.predictasiax.com
 * Repository: https://github.com/predictasiax/pax-typescript-sdk
 *
 * @example
 *     import { PaxClient } from "@predictasiax/api";
 *
 *     const pax = new PaxClient({ apiKey: "sk_live_..." });  // tier flag on key = sandbox vs production capability
 *
 *     // Resource-oriented API
 *     const account = await pax.account.retrieve();
 *
 *     // Auto-pagination
 *     for await (const market of pax.markets.list({ category: "crypto" })) {
 *       console.log(market.id, market.title);
 *     }
 *
 *     // Raw response access
 *     const { data, response, requestId } = await pax.account.retrieve().withResponse();
 */

// Client
export { PaxClient, VERSION } from "./client.js";
export type { PaxClientOptions } from "./client.js";

// Builder ref helper (Wave-2b 2026-09-08)
export { attachRef, clearRef } from "./attach-ref.js";
export type { AttachRefOptions, AttachRefResult } from "./attach-ref.js";

// HTTP + Options
export type { HttpClientOptions } from "./http.js";
export type { RequestOptions } from "./request-options.js";

// APIPromise + response typing
export { APIPromise } from "./api-promise.js";
export type { APIResponseInfo, WithResponseResult } from "./api-promise.js";

// Pagination
export { CursorPage, PagePromise } from "./pagination.js";
export type { CursorPageInit, CursorPageParams } from "./pagination.js";

// WebSocket
export { PaxWSClient } from "./ws-client.js";
export type { PaxWSClientOptions, WsEvent, WsHandler } from "./ws-client.js";

// Auth
export { signRequest, buildMessage } from "./auth.js";
export type { HmacHeaders, SignInput } from "./auth.js";

// Errors
export {
  PaxError,
  PaxAuthError,
  PaxWrongEnvKeyError,
  PaxValidationError,
  PaxNotFoundError,
  PaxSandboxOnlyError,
  PaxConflictError,
  PaxRateLimitError,
  PaxServerError,
  PaxReadOnlyModeError,
  PaxCircuitBreakerError,
  buildError,
} from "./errors.js";
export type { PaxErrorDetails, PaxErrorPayload } from "./errors.js";

// Retry
export { computeBackoff, runWithRetry } from "./retry.js";

// Resource classes (for advanced typing / DI)
export { MarketsResource } from "./resources/markets.js";
export type {
  ListMarketsParams,
  CreateMarketParams,
  CandlesParams,
  OrderbookParams,
  MarketTradesParams,
} from "./resources/markets.js";
export { TemplatesResource } from "./resources/templates.js";
export type { ListTemplatesParams } from "./resources/templates.js";
export { OrdersResource } from "./resources/orders.js";
export type {
  PlaceOrderParams, ListOrdersParams,
  BatchOrderResultItem, BatchCancelResultItem,
  BatchOrderSummary, BatchOrdersResult, BatchCancelResult,
} from "./resources/orders.js";
export { FeesResource } from "./resources/fees.js";
export type { FeeEstimateParams, FeeEstimate } from "./resources/fees.js";
export { AuditResource } from "./resources/audit.js";
export type { AuditStatus, AuditBatch, AuditEvent, MerkleProof } from "./resources/audit.js";
export { AccountResource } from "./resources/account.js";
export type { ListTradesParams } from "./resources/account.js";
export { KeysResource } from "./resources/keys.js";
export type { CreateKeyParams } from "./resources/keys.js";
export { SandboxResource, SandboxKeysResource, ApplyResource } from "./resources/sandbox.js";
export type { SandboxKeyMintParams, ApplyCreateParams } from "./resources/sandbox.js";
export { GrantsResource } from "./resources/grants.js";

// Domain types
export type {
  Env,
  ResponseMeta,
  Envelope,
  ListEnvelope,
  Decimal,
  Market,
  MarketStatus,
  MarketType,
  Category,
  Outcome,
  MarketTemplate,
  Candle,
  CandleInterval,
  Orderbook,
  OrderbookLevel,
  Trade,
  Side,
  Order,
  OrderType,
  OrderStatus,
  TimeInForce,
  Account,
  AccountBalance,
  Position,
  ApiKey,
  KeyScope,
  Tier,
  TierLimits,
  SandboxKeyResult,
  ApplicationResult,
  ApplicationStatus,
  HealthStatus,
  // Grants
  TokenGrant,
  GrantTier,
  GrantPhase,
  GrantVesting,
  GrantClaimResult,
  GrantEvent,
  GrantEventType,
} from "./types.js";
