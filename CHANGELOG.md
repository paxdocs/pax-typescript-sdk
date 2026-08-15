# Changelog

All notable changes to `@predictasiax/api` are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] — 2026-08-11

### Added

- **Grants resource** — `pax.grants.list() / .retrieve(id) / .events(id) / .claim(id)` for the PredictAsiaX **Builder Program** (PAX-token grants w/ cliff + linear vest, PULL claim model). Idempotency-Key auto-attached on `claim()` so a timed-out claim never double-credits.
- **Grant domain types** — `TokenGrant`, `GrantVesting`, `GrantClaimResult`, `GrantEvent`, `GrantTier`, `GrantPhase`, `GrantEventType`.

### Changed / Fixed

- **Retry policy tightened**: only genuine transport failures (`TypeError` from fetch — DNS/refused/TLS) are now retried. Client-side config errors (CRLF header injection, invalid URL, JSON serialization) throw immediately instead of being retried 5× × backoff. Faster failure + smaller attack window.

## [1.0.0] — 2026-08-10

Initial public release.

### Features

- **Resource-oriented API**: `pax.markets`, `pax.orders`, `pax.account`, `pax.templates`, `pax.keys`, `pax.sandbox`. Every REST endpoint is grouped under its resource.
- **Full TypeScript types** for every domain object: `Market`, `Order`, `Trade`, `Candle`, `Orderbook`, `Account`, `Position`, `MarketTemplate`, `ApiKey`, `FaucetResult`, `HealthStatus`.
- **Auto-pagination** via `PagePromise<T>` — `for await (const m of pax.markets.list())` walks pages lazily. Also supports manual `page.getNextPage()` and bounded `page.collect({ limit })`.
- **APIPromise wrapper** with `.withResponse()` (data + raw Response + requestId) and `.asResponse()` (raw Response only).
- **Request options** as second argument on every method: `signal`, `timeout`, `maxRetries`, `idempotencyKey`, `headers`. Idempotency-Key sent as an HTTP header (Stripe convention).
- **Isomorphic HMAC signing** — `node:crypto` in Node, WebCrypto in browser / Cloudflare Workers / Vercel Edge / Deno.
- **AbortSignal** on every request; chained with the SDK's internal timeout controller.
- **Retry with backoff** (full-jitter exponential) on 429 / 500 / 502 / 504. Respects `Retry-After`. Does not retry validation, sandbox-only, read-only-mode, circuit-breaker, or abort/timeout errors.
- **Error hierarchy**: `PaxError` → `PaxAuthError` → `PaxWrongEnvKeyError`, `PaxValidationError`, `PaxNotFoundError` → `PaxSandboxOnlyError`, `PaxConflictError`, `PaxRateLimitError`, `PaxServerError`, `PaxReadOnlyModeError`, `PaxCircuitBreakerError`. Every error carries `code`, `message`, `httpStatus`, `requestId`, `details`.
- **WebSocket client** with subscription memory — dynamic `subscribe()` / `unsubscribe()` calls are tracked and automatically resent on every reconnect. AUTH + LOCALE re-issued before subscriptions. JSON heartbeat every 25 s. Full-jitter exponential backoff.
- **Isomorphic WebSocket** — native `WebSocket` in browsers / Bun / Deno / Edge, `ws` package on Node.
- **Browser safety** — constructor throws in a browser environment unless `dangerouslyAllowBrowser: true` is set explicitly (prevents accidental key leaks in bundled apps).
- **ESM + CJS dual build** via tsup. `.d.ts` files ship in both flavors. Bundle size: ~32 KB ESM.
- **61 tests passing** across auth, errors, retry, client (URL/headers/errors/options/response wrapper), pagination, and security.

### Security hardening (see SECURITY.md)

- **HTTPS-only enforcement.** Constructor rejects `http://` unless the host is `localhost` / `127.0.0.1` / `::1`. Explicit `allowInsecureHttp: true` escape hatch for lab environments.
- **`redirect: manual`** on every fetch — server-initiated redirects (including downgrades and cross-origin re-targets) are refused.
- **`Cache-Control: no-store`** on every request — proxies / CDNs / browser caches cannot retain authenticated responses. Callers cannot override.
- **Auto Idempotency-Key** on POST / PUT / PATCH. Fresh UUID per logical call (via `crypto.randomUUID`), reused across every retry — prevents double-executed orders on network flakiness. Opt-out via `idempotencyKey: null` or `autoIdempotency: false`.
- **CR / LF / NUL injection guard** on caller-supplied header names + values — throws before the request leaves the SDK.
- **Response body size cap** (10 MB default, `maxResponseBytes` configurable). Streamed reader checks both `Content-Length` and chunk-by-chunk to reject unbounded payloads from a compromised server or MITM.
- **`clockOffsetMs`** option — compensates for a drifted local clock when signing HMAC timestamps, without weakening the server's ±30 s window.
- **Auth headers are protected.** `X-Api-Key`, `Authorization`, `POLY_*`, `Idempotency-Key`, `Cache-Control` cannot be overridden via `opts.headers`.
- **No env-var URL override, no env-var credential loading.** All configuration must be passed explicitly to the constructor — blocks supply-chain hijack where a malicious dependency sets `process.env.PAX_BASE_URL` or reads keys off `process.env`.
- **Zero runtime dependencies.** `ws` moved to `peerDependencies.optional` — Node uses it, browser bundlers tree-shake it out.
- **Browser opt-in guard.** Constructor throws in a browser environment unless `dangerouslyAllowBrowser: true` — server-side keys can't accidentally ship to end-users.
- **Timing / abort correctness.** Cancellation listeners are removed on request completion so cancelled or timed-out requests don't leak `AbortSignal` listeners on the user's controller.
