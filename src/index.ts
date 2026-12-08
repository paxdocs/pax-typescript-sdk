/**
 * @predictasiax/api — Official TypeScript SDK for the PredictAsiaX API gateway
 * (https://api.predictasiax.com).
 *
 * Docs: https://docs.predictasiax.com
 * Repository: https://github.com/paxdocs/pax-typescript-sdk
 */

// Client
export { PaxClient, VERSION } from "./client.js";
export type { PaxClientOptions } from "./client.js";

// Builder ref helper (Wave-2b 2026-09-08)
export { attachRef, clearRef } from "./attach-ref.js";
export type { AttachRefOptions, AttachRefResult } from "./attach-ref.js";

// HTTP + Options
export type { HttpClientOptions } from "./http.js";
export { DEFAULT_BASE_URL, normalizeBaseUrl } from "./http.js";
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
export { signRequest, buildCanonical } from "./auth.js";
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
  ListMarketsParams, CreateMarketParams, PriceHistoryRange, QuoteParams, Quote, MarketResolution, WaitForSettlementOptions,
} from "./resources/markets.js";
export { TemplatesResource } from "./resources/templates.js";
export type { ListTemplatesParams } from "./resources/templates.js";
export { OrdersResource, normalizeOrderStatus } from "./resources/orders.js";
export type {
  PlaceOrderParams, ListOrdersParams, OrderHistoryParams, OrderRow, OrderList,
  BatchOrderResultItem, BatchOrdersResult, PlacedOrder, OrderListStatus, OrderEventSource, WaitForFillOptions, WaitForFillResult,
} from "./resources/orders.js";
export { PaxWaitTimeoutError, PaxWaitAbortedError, isTransientWaitError } from "./wait.js";
export { FeesResource } from "./resources/fees.js";
export type { FeeEstimateParams, FeeEstimate } from "./resources/fees.js";
export { AuditResource, expectedProofLength, fieldsMatchCanonical } from "./resources/audit.js";
export type { AuditStatus, AuditBatch, AuditAnchor, AuditEvent, MerkleProof, AuditVerification, AuditChainVerification, AnchoredBatch } from "./resources/audit.js";
export { AccountResource } from "./resources/account.js";
export { SettleResource } from "./resources/settle.js";
export { SandboxResource, SandboxKeysResource, ApplyResource } from "./resources/sandbox.js";
export type { SandboxKeyMintParams, ApplyCreateParams } from "./resources/sandbox.js";
export { GrantsResource } from "./resources/grants.js";
export {
  WebhooksResource, ConnectResource, TradersResource, DataResource, BuilderFeeResource,
  PriceAlertsResource, LeaderboardResource, BuilderResource,
} from "./resources/platform.js";
export type {
  WebhookEventType, CreateWebhookParams, ConnectScope, DeviceRequest, AppConnection, DevicePoll,
  WaitForConnectionOptions, ExportFile, ExportManifest, CreatePriceAlertParams,
  TraderTradesFilter, TraderTradesParams, TraderPositionsParams,
} from "./resources/platform.js";
export {
  verifyWebhookSignature, constructWebhookEvent, parseWebhookSignatureHeader, PaxWebhookSignatureError,
} from "./webhook-verify.js";
export type { VerifyWebhookOptions, WebhookEvent } from "./webhook-verify.js";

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
