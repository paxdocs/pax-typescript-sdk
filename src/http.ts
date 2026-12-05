/**
 * Low-level HTTP transport for the PAX SDK.
 *
 * Security posture:
 *   - HTTPS-only enforcement (http:// blocked unless target is localhost/loopback)
 *   - Response body size cap (default 10 MB, configurable) — prevents unbounded
 *     read from a compromised server or MITM
 *   - Auto Idempotency-Key on POST/PUT/PATCH — same key reused across retries,
 *     prevents double-execution on network flakiness
 *   - `Cache-Control: no-store` on every request — prevents intermediary caches
 *     retaining authenticated responses
 *   - `Referrer-Policy` compatible via `no-referrer` header
 *   - HMAC (PAX-* headers) re-signed per attempt; clock offset via client option
 *   - CR/LF injection on user headers rejected in mergeHeaders
 *   - `redirect: manual` — refuses server-initiated redirects that could
 *     downgrade to plaintext or cross-origin
 */

import { signRequest } from "./auth.js";
import { buildError, PaxErrorPayload, PaxError } from "./errors.js";
import type { Env } from "./types.js";
import { chainSignals, mergeHeaders, type RequestOptions } from "./request-options.js";
import { runWithRetry } from "./retry.js";

export const VERSION = "3.4.2";

// One origin for every environment; sandbox is a tier on the key. Resource
// methods add the `/v1/...` path, so the base URL is the origin only.
export const DEFAULT_BASE_URL = "https://api.predictasiax.com";
const API_KEY_PREFIXES = ["sk_live_", "sk_test_", "pax_"];

/** Strip a trailing slash and a trailing `/v1` so paths never double to /v1/v1. */
export function normalizeBaseUrl(url: string): string {
  let u = url.trim().replace(/\/+$/, "");
  if (u.endsWith("/v1")) u = u.slice(0, -3);
  return u;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 5;
const DEFAULT_MAX_RESPONSE_BYTES = 10 * 1024 * 1024; // 10 MB
const DEFAULT_USER_AGENT = `pax-api-ts/${VERSION}`;
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export interface HttpClientOptions {
  /** `sk_live_...` key. Alone: sent as `Authorization: Bearer`. With `keyId`: HMAC signing key. */
  apiKey?: string;
  /** Key id (`api_...`). Enables HMAC request signing with PAX-* headers. */
  keyId?: string;
  bearerToken?: string;
  /** @deprecated Not part of the PAX API; passing it throws. Use `keyId` + `apiKey`. */
  secret?: string;
  /** @deprecated Not part of the PAX API; passing it throws. Use `keyId` + `apiKey`. */
  passphrase?: string;
  /** Accepted for compatibility; every env uses the same host. */
  env?: Env;
  baseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  userAgent?: string;
  /** Injectable fetch — for testing, edge runtimes, or custom dispatchers. */
  fetch?: typeof globalThis.fetch;
  /** Extra fields passed through to every fetch() call. */
  fetchOptions?: Omit<RequestInit, "method" | "headers" | "body" | "signal">;
  /** Set to `true` if you know what you're doing and want to use this in a browser. */
  dangerouslyAllowBrowser?: boolean;
  /**
   * Response body size cap in bytes. Default 10 MB. Guards against unbounded
   * reads from a compromised server or MITM proxy.
   */
  maxResponseBytes?: number;
  /**
   * Auto-generate `Idempotency-Key` on POST/PUT/PATCH/DELETE when caller does not
   * provide one. Same key is reused across all retries of a single call.
   * Default: `true`. Set to `false` to require callers to always provide
   * their own key.
   */
  autoIdempotency?: boolean;
  /**
   * Milliseconds added to `Date.now()` when constructing HMAC timestamps.
   * Use to compensate for a locally-drifted clock (e.g. from `serverTime - Date.now()`).
   * The gateway accepts ±300 s.
   */
  clockOffsetMs?: number;
  /**
   * Allow `http://` on non-loopback hosts. **DO NOT USE IN PRODUCTION.** Only
   * for local dev tools using cleartext for reasons like packet inspection.
   */
  allowInsecureHttp?: boolean;
}

export type QueryParams = Record<string, string | number | boolean | string[] | null | undefined>;

export interface RawResponse<T> {
  /** The parsed JSON envelope returned by the server (typed as T by the caller). */
  body: T;
  /** The underlying Fetch Response. Body has already been consumed. */
  response: Response;
}

// ── Helpers ─────────────────────────────────────────────────────────────────
function isLoopback(hostname: string): boolean {
  // URL.hostname keeps the brackets of an IPv6 literal ("[::1]").
  const h = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h.endsWith(".localhost");
}

function validateBaseUrl(url: string, allowInsecureHttp: boolean): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Invalid baseUrl: ${url}`);
  }
  // Request paths are appended to baseUrl as a string: a query or fragment in it would swallow
  // the path, and credentials in it would be sent to the host on every request.
  if (parsed.username || parsed.password) throw new Error("baseUrl must not contain credentials");
  if (parsed.search || parsed.hash || /[?#]/.test(url)) throw new Error("baseUrl must not contain a query or fragment");
  if (parsed.protocol === "https:") return;
  if (parsed.protocol === "http:") {
    if (isLoopback(parsed.hostname)) return;
    if (allowInsecureHttp) return;
    throw new Error(
      `baseUrl must use https:// (got ${parsed.protocol}//${parsed.hostname}). ` +
      `Localhost is exempt. To knowingly allow cleartext on non-loopback hosts, ` +
      `set \`allowInsecureHttp: true\` — never do this in production.`,
    );
  }
  throw new Error(`Unsupported baseUrl protocol: ${parsed.protocol}`);
}

function randomId(): string {
  const g = globalThis.crypto;
  if (g && typeof g.randomUUID === "function") return g.randomUUID();
  if (g && typeof g.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    g.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  throw new Error("No secure random source available for idempotency-key generation");
}

async function readCappedText(response: Response, maxBytes: number): Promise<string> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const len = parseInt(contentLengthHeader, 10);
    if (!isNaN(len) && len > maxBytes) {
      throw new PaxError({
        code: "RESPONSE_TOO_LARGE",
        message: `Response body ${len} bytes exceeds cap ${maxBytes}`,
        httpStatus: response.status,
      });
    }
  }
  if (!response.body) return await response.text();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* ignore */ }
        throw new PaxError({
          code: "RESPONSE_TOO_LARGE",
          message: `Response body exceeded cap ${maxBytes} bytes`,
          httpStatus: response.status,
        });
      }
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch { /* ignore */ }
  }
  const buf = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) { buf.set(c, offset); offset += c.byteLength; }
  return new TextDecoder("utf-8", { fatal: false }).decode(buf);
}

// ── Client ──────────────────────────────────────────────────────────────────
export class HttpClient {
  readonly baseUrl: string;
  readonly userAgent: string;

  /** "hmac" | "api_key" | "bearer" | "none" */
  get authMode(): string {
    if (this.keyId && this.apiKey) return "hmac";
    if (this.apiKey) return "api_key";
    if (this.bearerToken) return "bearer";
    return "none";
  }
  private readonly apiKey?: string;
  private readonly keyId?: string;
  private readonly bearerToken?: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly maxResponseBytes: number;
  private readonly autoIdempotency: boolean;
  private readonly clockOffsetMs: number;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly fetchOptions: HttpClientOptions["fetchOptions"];

  constructor(opts: HttpClientOptions) {
    if (opts.secret !== undefined || opts.passphrase !== undefined) {
      throw new Error(
        "secret/passphrase are not part of the PAX API. For HMAC signing pass " +
        "apiKey: 'sk_live_...' (the HMAC key) and keyId: 'api_...' (sent as PAX-ADDRESS).",
      );
    }
    const apiKey = opts.apiKey === "anonymous" ? undefined : opts.apiKey;
    if (apiKey !== undefined && !API_KEY_PREFIXES.some((p) => apiKey.startsWith(p))) {
      throw new Error("apiKey must start with sk_live_, sk_test_ or pax_");
    }
    if (opts.keyId !== undefined && !apiKey) {
      throw new Error("keyId (HMAC) needs apiKey: 'sk_live_...' as the signing key");
    }
    if (apiKey && opts.bearerToken) {
      throw new Error("Pass either apiKey or bearerToken, not both");
    }
    if (typeof window !== "undefined" && !opts.dangerouslyAllowBrowser) {
      throw new Error(
        "It looks like you're running PAX SDK in a browser. Server-side keys should never ship to end-users. " +
        "If this is intentional (e.g. read-only sandbox key on a dev tool), pass `dangerouslyAllowBrowser: true`.",
      );
    }
    this.apiKey = apiKey;
    this.keyId = opts.keyId;
    this.bearerToken = opts.bearerToken;
    const rawBaseUrl = normalizeBaseUrl(opts.baseUrl ?? DEFAULT_BASE_URL);
    validateBaseUrl(rawBaseUrl, opts.allowInsecureHttp ?? false);
    this.baseUrl = rawBaseUrl;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = opts.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.maxResponseBytes = opts.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    this.autoIdempotency = opts.autoIdempotency ?? true;
    this.clockOffsetMs = opts.clockOffsetMs ?? 0;
    this.userAgent = opts.userAgent ?? DEFAULT_USER_AGENT;
    this.fetchImpl = opts.fetch ?? globalThis.fetch;
    this.fetchOptions = opts.fetchOptions;
    if (!this.fetchImpl) {
      throw new Error("fetch is not available — Node 18+ required, or pass a fetch impl in opts.fetch");
    }
  }

  private buildQueryString(params?: QueryParams): string {
    if (!params) return "";
    const usp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null) continue;
      if (Array.isArray(v)) v.forEach((item) => usp.append(k, String(item)));
      else usp.append(k, String(v));
    }
    const qs = usp.toString();
    return qs ? `?${qs}` : "";
  }

  private async buildHeaders(
    method: string,
    pathWithQuery: string,
    body: string,
    idempotencyKey: string | null,
    opts?: RequestOptions,
  ): Promise<Record<string, string>> {
    const managed: Record<string, string> = {
      "User-Agent": this.userAgent,
      Accept: "application/json",
      // Prevent intermediary caches (browser, corporate proxy, CDN) from
      // retaining authenticated responses.
      "Cache-Control": "no-store",
    };
    if (body) managed["Content-Type"] = "application/json";
    if (idempotencyKey) managed["Idempotency-Key"] = idempotencyKey;
    if (this.keyId && this.apiKey) {
      // Fresh timestamp + nonce on every attempt; the key is never sent.
      const sig = await signRequest({
        method,
        pathWithQuery,
        body,
        keyId: this.keyId,
        apiKey: this.apiKey,
        timestampSec: (Date.now() + this.clockOffsetMs) / 1000,
      });
      Object.assign(managed, sig);
    } else if (this.apiKey) {
      managed["Authorization"] = `Bearer ${this.apiKey}`;
    } else if (this.bearerToken) {
      managed["Authorization"] = `Bearer ${this.bearerToken}`;
    }
    return mergeHeaders(managed, opts?.headers);
  }

  private resolveIdempotencyKey(method: string, opts?: RequestOptions): string | null {
    if (opts && "idempotencyKey" in opts) {
      // Explicit `null` = opt-out. Any string = use as-is.
      return opts.idempotencyKey ?? null;
    }
    if (this.autoIdempotency && MUTATING_METHODS.has(method.toUpperCase())) {
      return randomId();
    }
    return null;
  }

  private async attempt<T>(
    method: string,
    path: string,
    params: QueryParams | undefined,
    jsonBody: unknown,
    idempotencyKey: string | null,
    opts: RequestOptions | undefined,
  ): Promise<RawResponse<T>> {
    const qs = this.buildQueryString(params);
    const pathWithQuery = path + qs;
    const url = this.baseUrl + pathWithQuery;
    const body = jsonBody !== undefined ? JSON.stringify(jsonBody) : "";
    const headers = await this.buildHeaders(method, pathWithQuery, body, idempotencyKey, opts);
    const timeout = opts?.timeout ?? this.timeoutMs;
    const maxResponseBytes = opts?.maxResponseBytes ?? this.maxResponseBytes;
    const { signal, cleanup } = chainSignals(opts?.signal, timeout);
    if (signal.aborted) {
      cleanup();
      throw new DOMException("Request aborted before dispatch", "AbortError");
    }

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        ...this.fetchOptions,
        method,
        headers,
        body: body || undefined,
        redirect: "manual",
        signal,
      });
    } finally {
      cleanup();
    }

    let payload: unknown;
    let text = "";
    try {
      text = await readCappedText(response, maxResponseBytes);
    } catch (e) {
      if (e instanceof PaxError) throw e;
      throw e;
    }
    try {
      payload = text ? JSON.parse(text) : {};
    } catch {
      payload = {
        ok: false,
        error: { code: "MALFORMED_RESPONSE", message: text.slice(0, 300) },
      };
    }

    // Success needs a positive signal, not just the absence of ok:false. A 3xx (redirects are
    // never followed, so its body is empty) and a 2xx carrying only an `error` member are
    // failures: treating them as success let an order call "succeed" with no order.
    const p = (payload && typeof payload === "object" ? payload : null) as Record<string, unknown> | null;
    const errorOnly = !!p && p.error != null && p.ok !== true && p.data === undefined;
    const isOkEnvelope = !!p && p.ok !== false && !errorOnly;

    if (response.status >= 300 && response.status < 400) {
      throw buildError(response.status, {
        ok: false,
        error: { code: "UNEXPECTED_REDIRECT", message: `HTTP ${response.status} redirect refused` },
      } as PaxErrorPayload, null);
    }
    if (response.status >= 400 || response.status < 200 || !isOkEnvelope) {
      const retryAfterHeader = response.headers.get("Retry-After");
      const retryAfter = retryAfterHeader !== null ? Number(retryAfterHeader) || null : null;
      throw buildError(response.status, payload as PaxErrorPayload, retryAfter);
    }

    return { body: payload as T, response };
  }

  /**
   * Execute a request with retry-with-backoff on transient failures.
   * Returns the parsed envelope plus the raw Response.
   *
   * The idempotency key is resolved ONCE per call and reused across every
   * retry — this is what prevents double-execution on network flakiness.
   */
  request<T>(
    method: string,
    path: string,
    params?: QueryParams,
    jsonBody?: unknown,
    opts?: RequestOptions,
  ): Promise<RawResponse<T>> {
    const maxAttempts = opts?.maxRetries ?? this.maxRetries;
    const idempotencyKey = this.resolveIdempotencyKey(method, opts);
    return runWithRetry(
      () => this.attempt<T>(method, path, params, jsonBody, idempotencyKey, opts),
      { maxAttempts },
    );
  }
}
