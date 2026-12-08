# @predictasiax/api Changelog

## v3.5.1 — 2026-12-08

### Added
- `traders.trades(name, params)` pages through a trader's full history: `cursor` (the previous page's `next_cursor`) and filters `market_id`, `side`, `role` (`"taker"` / `"maker"`), `since_ms`, `until_ms`, `min_notional`. `traders.iterTrades(name, filter)` is an async iterator over every trade.
- `traders.positions(name, { limit, offset, sort })`: `GET /v1/traders/{name}/positions`, the trader's positions with their value, unrealized P&L and status, and a summary over all of them.

## v3.5.0 — 2026-12-07

### Added
- `orders.place` / `placeBatch` take `action` (`"buy"`, default, or `"sell"`) and `orderType` (`"limit"`, default, `"market"`, `"ioc"`, `"fok"`, `"post_only"`), as `POST /v1/orders` accepts. `price` is optional and must be omitted for a market order. Before 3.5.0 the SDK could only place limit buys.
- `verifyWebhookSignature(rawBody, header, secrets, { toleranceMs })` and `constructWebhookEvent(...)`: check `X-PAX-Signature` (HMAC-SHA256 over `<t>.<raw_body>`, any matching `v1=` accepted, so both secrets work during the 24h rotation grace) and parse the event. `parseWebhookSignatureHeader()`, `PaxWebhookSignatureError`.
- `webhooks`: `list`, `create`, `retrieve`, `update`, `disable`, `rotateSecret`, `deliveries`, `replay`, `test`, `events`. `WebhookEventType` lists the 13 event types, including the new `market.created`, `app.connection.created`, `app.connection.revoked`, `settlement.credited`, `deposit.credited` and `deposit.reversed`.
- `connect`: connect a user from a bot, CLI or agent with no web page of its own. `startDevice({ clientId, scope })` returns a predictasiax.com consent link to show (`verification_uri_complete`) and a `device_code`; `waitForConnection(request)` polls `POST /v1/connect/device/token` until the user approves and resolves the connection (`account_ref` pxu_...), or throws `ACCESS_DENIED` / `DEVICE_REQUEST_EXPIRED`. `pollDevice()` polls once.
- `orders.place()` and `orders.list()` take `onBehalfOf` (a connected user's `pxu_...`) and `subaccountSlot`; `orders.cancelFor(orderId, { onBehalfOf | subaccountSlot })`.
- `traders.retrieve(name)` and `traders.trades(name, { limit })`: public trader profiles by public name (`GET /v1/traders/{name}`).
- `data.exports()` and `data.download(kind, date)`: the daily public files (`trades` of each UTC day, `markets` at the end of each day) as gzip-compressed CSV.
- `builderFee`: `retrieve`, `retrieveFor(builderId)`, `schedule({ takerBps, makerBps })`, `cancelPending`, `earnings`, `ledger`, and the account side `approvals`, `approve`, `revokeApproval`.
- `priceAlerts`: `list`, `create`, `retrieve`, `cancel` (one-shot alerts that fire `price.alert.triggered`).
- `leaderboard.traders()` and `leaderboard.largestTrades()`; `builder.me()`, `builder.tierProgress()`, `builder.leaderboardRank()`.
- `client.request(method, path, { query, body })`: any endpoint of the API reference with the client's auth, retries and idempotency.

## v3.4.2 — 2026-12-05

### Changed
- Package links: questions and bug reports go to support@predictasiax.com. No code changes.

## v3.4.1 — 2026-12-02

### Security
- `verifyEvent`, `verifyChain` and `fieldsMatchCanonical`: the `created_at_ms` binding rejects a `created_at` with an out-of-range component (month 00 or 13, a day the month does not have, hour 24, minute or second 60, offset hour above 23 or minute above 59, year 0000). The conversion used `Date.UTC`, which rolled such values into a neighbouring date, so a `created_at_ms` for a date that does not exist was accepted; it also read years 0001-0099 as 1901-1999. Both SDKs now give the same verdict on the shared vectors in `tests/fixtures/iso_to_ms_vectors.json` (Python `pax-api` 3.3.2).

## v3.4.0 — 2026-12-01

### Added
- `markets.quote(id, { side, action, amount | shares })`: average price, fee, total, best and worst price and whether the book fills the whole size, without placing anything (`GET /v1/markets/{id}/quote`, public).
- `orders.waitForFill(orderOrPlaceResult, { marketId, until, timeoutMs, pollIntervalMs, ws, signal })`: waits until the order is filled, cancelled, expired or rejected (`until: "any_fill"` also stops at the first partial fill) and returns the order as read over REST, with its normalized status and filled size. A connected `PaxWSClient` passed as `ws` ends the wait as soon as a `user_orders_update` for that order arrives; the result is still read over REST.
- `markets.waitForSettlement(id, { timeoutMs, pollIntervalMs, signal })`: polls `GET /v1/markets/{id}/resolution` until `status` is `settled` and returns it.
- `PaxWaitTimeoutError` (code `WAIT_TIMEOUT`, `last` = last state read) and `PaxWaitAbortedError` (code `WAIT_ABORTED`). Both waits keep going through 429, 5xx and network errors (`isTransientWaitError`); any other error is thrown.
- `orders.list()` takes `status` (one or a list), `marketId`, `fromMs`, `toMs` and `cursor`; `OrderList.next_cursor` is set when the page is full.
- `orders.place()` is typed: it resolves to `PlacedOrder` (`order_id`, `status`, `filled_size`, ...) instead of `unknown`, so its result can be passed straight to `waitForFill`.
- `normalizeOrderStatus()`: one lower-case spelling per state (`PARTIAL` and `partially_filled` -> `partially_filled`, `canceled` -> `cancelled`).

## v3.3.4 — 2026-11-30

### Security
- `verifyEvent` (and `verify`): a `root` that is passed must be a valid 64-hex Merkle root, either bare or as the anchored batch's `merkle_root`. An anchored batch without `merkle_root` fell back to the root inside the proof response while the result still said `independent: true`; it now fails with a reason, as any other unusable root does. `independent` is true only when the Merkle check ran against the passed root.
- `verifyEvent`, `verifyEventHash`, `verifyChain` and `fieldsMatchCanonical` never throw on JSON-shaped input; anything malformed is `false` / `ok: false`. A `canonical` nested more than 64 levels deep is refused (same bound as the Python SDK).
- `verifyEvent` checks the proof's `leaf_count` against the batch bounds (`last_seq - first_seq + 1`) as `checks.leaf_count_agrees`, and `expected_proof_length` must be that integer (a numeric string no longer passes). When the anchored batch you pass includes `batch_num`, `checks.batch_matches_anchor` also requires the proof's `batch.batch_num` to equal it.
- `AuditVerification.unauthenticatedProofFields` lists the served proof fields nothing verifiable commits to (`verify_algo`, `verify_snippet`, `batch.anchored_at_ms`, `batch.anchor_target`, `batch.anchor_ref`, `batch.anchor_public_url`, and `batch.batch_num` unless your anchored batch names one). `ok` says nothing about them.
- `verifyChain` requires every bound field `canonical` carries to be served, as `verifyEvent` does, so an event with its `payload` (or `created_at_ms`) removed is a `fields_mismatch` break. Pass `getEvent()` data, which serves every bound field. Seqs must be safe integers; anything else is a `seq_invalid` break (`seq: null`).

## v3.3.3 — 2026-11-28

### Security
- `verifyEvent` (and `verify`) check `batch_seq` (and the proof's `leaf_index`) against the event's position in the batch, `seq - first_seq`, as `checks.position_in_batch`. Before, a served `batch_seq` was never compared to anything.
- `AuditVerification.unauthenticatedFields` lists the served fields nothing verifiable commits to: `batch_id` and `hash_recipe`. `batch_id` is the server's internal label for a batch and appears in neither `canonical`, the Merkle root nor the anchored batch, so `ok` says nothing about it; identify a batch by `batch_num` / `first_seq` / `last_seq`.

## v3.3.2 — 2026-11-28

### Security
- `baseUrl` (and the WebSocket `apiBaseUrl`) refuse a query or fragment, and `baseUrl` and the WebSocket `url` refuse embedded credentials. Request paths are appended to `baseUrl` as text, so `https://host/?x=` or `https://host/#` swallowed every path and sent each request to the host's root.
- `http://` is accepted for an IPv6 loopback literal (`http://[::1]:8080`); `URL.hostname` keeps the brackets, so it was refused.
- `AuditResource.getEvent`, `getProof`, `getBatch` and `getAnchor` take only an integer (`seq` from 1, `batchNum` from 0) and throw a `TypeError` otherwise. A string such as `"1/../../v1/keys/self"` was placed into the path, so the request (with your key) reached another endpoint.
- `verifyEvent` (and `verify`) accept the anchored batch `{ merkle_root, first_seq, last_seq }` in place of a bare root. Its bounds then set the seq range and the proof length, and `checks.batch_matches_anchor` fails if the API reports other bounds. With a bare root the bounds still come from the proof response. Bounds must be safe integers with `first_seq >= 1`.
- `fieldsMatchCanonical` binds `created_at_ms` to `canonical.created_at` (milliseconds, sub-millisecond digits truncated). New option `{ requireAll: true }` fails when a bound field `canonical` carries is not served; `verifyEvent` uses it.
- `verifyChain` checks the fields passed with each event against its `canonical` and reports `fields_mismatch`.

## v3.3.1 — 2026-11-24

### Security
- `AuditResource.verifyEventHash`, `verifyEvent`, `verifyChain` and `fieldsMatchCanonical` refuse a `canonical` that repeats a key in any object. JSON parsers disagree on which copy of a repeated key wins, so the same hashed bytes could be read two ways; `canonical` must now have exactly one reading. `parseLossless` throws on a repeated key and stores a `__proto__` key as plain data.
- `fieldsMatchCanonical` compares by type as well as value. A served string matches only the identical string in `canonical`, a number only a number of the same exact decimal value, and `true`/`false`/`null` only themselves. Before, any numeric-looking string compared equal to a number (`"1234"`, `1234` and `"1.234e3"` were one value), including in identity fields such as `event_id`. The one allowance left is inside `payload`, where a number in `canonical` may be served as its plain decimal string (no exponent), because the API returns numbers a double cannot hold exactly that way.
- `verifyEventHash` requires `seq` to be the same number in the event and in `canonical` (a string `seq` no longer passes).

## v3.3.0 — 2026-11-24

### Deprecated
- `attachRef()` and `clearRef()`. PAX now records a user's acquisition builder only when the user creates their predictasiax.com account from a builder link (the widget's trade link, or a predictasiax.com URL carrying `?ref_app=<builder id>`). The `X-Builder-Ref` header `attachRef()` produced no longer records anything, so `attachRef()` now returns empty `headers` (the header is no longer sent) and logs one deprecation warning per process. It still reads and stores a ref, so existing code keeps working. Both are removed in 4.0.

### Fixed
- `VERSION` (and the `User-Agent` it sets) still said `3.1.0` in 3.2.0. It now matches the package version, and a test keeps the two in step.

## v3.2.0 — 2026-11-24

### Added
- `AuditResource.verifyChain(events)`: checks that a range of events forms one unbroken chain (contiguous seqs, each `prev_event_hash` equal to the previous `event_hash`, every `event_hash` recomputes). Reports `seq_gap`, `prev_hash_mismatch`, `event_hash_invalid` and `duplicate_seq`.
- `verifyEvent` results carry `rootSource` (`"proof"` or `"provided"`) and `independent`. A root taken from the proof response only shows the API agrees with itself; pass the anchored root for an independent check.
- `ApplicationResult` types the fields `/v1/apply` returns (`builder_id`, `app_id`, `api_key_id`, `client_id`, `tier`, `caps`, `portal_url`, `notice`) and the `approved` status.

### Fixed
- `fields_match_canonical` compared numbers as doubles, so two amounts that differ only beyond ~16 significant digits (or beyond 2^53) were treated as equal. `canonical` is now parsed losslessly and numbers compare as exact decimals.
- A 3xx response was treated as success. It now throws `UNEXPECTED_REDIRECT`.
- A 2xx response whose body is only an `error` object (no `data`, `ok` not true) was returned as data; it now throws.
- `PaxWSClient`: `auth_denied` and `force_logout` frames were delivered only to `on(...)` handlers, so private channels could go quiet while the client looked healthy. They now also reach `onError` (`WS_AUTH_DENIED`, `WS_FORCE_LOGOUT`).
- `PaxWSClient` `apiBaseUrl` (where the API key is sent to mint a token) is held to the same rule as `baseUrl`: `https://`, cleartext only for loopback, no credentials in the URL. The token request no longer follows redirects.

## v3.1.0 — 2026-11-23

### Added
- `account.wsToken()` — `POST /v1/ws/token`, a single-use WebSocket sign-in token (15 min, scope `orders:read`).
- `PaxWSClient` option `tokenProvider`, called on every connect and reconnect; `apiBaseUrl` for the token endpoint.

### Fixed
- `PaxWSClient({ apiKey })` sent the API key itself in `AUTH`, which the server rejected (and which put the key on the socket). It now mints a sign-in token over HTTPS for each connect; the key is never sent on the socket. A reconnect gets a new token (tokens work once).
- The heartbeat sent `{"method":"PING"}`, which the server ignores; it now sends `{"type":"ping"}`.
- `auth()` is async and fetches a fresh token when none is passed.

## v3.0.1 — 2026-11-23

### Security
- `PaxWSClient` accepts only `wss://` URLs; `ws://` is accepted for a loopback host only. The AUTH frame carries the credential. (REST `baseUrl` already required `https://`.)
- `attachRef()`: first write wins. A `?ref=` in the URL is persisted only when no ref is stored yet, so a later link cannot replace the referral that brought the user in. An explicit `ref` option (or `clearRef()` first) still replaces it. The previous code overwrote the stored ref on every URL hit, contrary to its own documentation.
- `verifyEvent` adds a `fields_match_canonical` check: `seq`, `event_type`, `payload`, `event_id`, `emitter`, `schema_version` and `idempotency_key` in the response must equal the values inside the hashed `canonical`. Numbers compare by value (the API serves numbers beyond double precision as decimal strings). New export `fieldsMatchCanonical`.
- When the API withholds `canonical` (public view of an event that names an account), `verifyEvent` returns `ok: false` and says only Merkle inclusion was checked.

## v3.0.0 — 2026-11-23

2.x could not authenticate against the gateway. This release aligns the SDK with what `https://api.predictasiax.com` actually serves.

### Fixed
- Default base URL is the origin `https://api.predictasiax.com`. 2.x used `.../v1` and then added `/v1` again, so every call hit `/v1/v1/...` (404). A `baseUrl` ending in `/v1` is now normalised.
- API keys are sent as `Authorization: Bearer sk_live_...`. 2.x sent `X-Api-Key`, which the gateway ignores.
- HMAC signing matches the gateway: `PAX-ADDRESS` (key id), `PAX-TIMESTAMP` (seconds), `PAX-NONCE`, `PAX-SIGNATURE` = base64 HMAC-SHA256 keyed with the full `sk_live_` key over `timestamp\nnonce\nMETHOD\npathWithQuery\nbody`, re-signed on every attempt.
- `orders.place` sends the fields the gateway requires (`side` yes/no, `price`, `size`, `client_order_id`); `client_order_id` is generated once per call when omitted, so a retry cannot place a second order. Idempotency-Key also covers DELETE.
- Every method targets a route the gateway serves (see Changed / Removed).

### Security
- `AuditResource.verifyProof(leaf, root, proof, expectedLength)` / `verifyProofAsync` now require the expected proof length and 32-byte hex elements. Without it, an interior node plus a shortened proof verified as a leaf (second-preimage).
- New `expectedProofLength`, `AuditResource.verifyEventHash` (recomputes `sha256(prev_event_hash + canonical)`), `AuditResource.verifyEvent`, and `pax.audit.verify(seq)` running every check.
- PAX-* / POLY-* signing headers added to the caller-protected header list.

### Changed
- Credentials: `{ apiKey }`, `{ apiKey, keyId }` for HMAC, or `{ bearerToken }`; no credentials allowed for public endpoints. `secret` / `passphrase` throw with a migration hint.
- `account.retrieve()` → `account.balance()` (`/v1/balance`; `retrieve` kept as an alias); `account.positions()` → `/v1/positions`; new `account.portfolio()`.
- `orders.list()` → `GET /v1/orders` (returns `{ orders, count }`); new `orders.history()`; `cancelBatch` → `cancelAll({ marketId })`.
- `markets.orderbook(id)` → `/v1/markets/{id}/orderbook`; `candles` → `priceHistory(id, { range })`; new `categories()`, `resolution()`; `markets.create` → `POST /v1/composer/markets` with the composer fields; `markets.list` reads the gateway's `data.markets` / `data.page.next_cursor`.
- `sandboxKeys.mint({ orgName, contactHandle })` (was `contactEmail`, ignored by the gateway).
- Audit types use the live `*_ms` timestamp fields; `getAnchor` returns `AuditAnchor`.

### Removed (no gateway route)
- `markets.trades`, `account.trades`, the `keys` resource, `settle.adminBuilder`, `settle.adminCreator`, `buildMessage` (replaced by `buildCanonical`).

## v2.5.1 — 2026-10-31

**Bugfix: Merkle inclusion-proof verifier now hashes raw bytes, not hex strings —
and `verifyProof()` no longer crashes under native ESM.**

### Fixed
- `Audit.verifyProof()` / `verifyProofAsync()` previously hashed the 64-character
  hex **strings** of each digest (UTF-8 bytes), instead of decoding each hex
  digest to its raw 32 bytes first. The publisher builds `merkle_root` as a
  sorted-pair SHA-256 over the **raw 32-byte digests**, so the SDK computed a
  different root and rejected every authentic proof returned by
  `/v1/audit/proof/{seq}`. Fail-closed — the bug could only reject valid proofs,
  never accept a forged one, so no verification was ever falsely passed.
- Both code paths now decode hex to raw bytes, sort the pair by byte value,
  concat the raw bytes, then SHA-256 — bit-identical to the publisher and to
  OpenZeppelin's `bytes32` `MerkleProof.verify`. Proofs from the live API now
  verify locally.
- `verifyProof()` (the synchronous variant) previously called `require("crypto")`,
  which throws `Dynamic require of "crypto" is not supported` in the ESM build
  (`dist/index.js`) — so every ESM consumer calling it crashed rather than
  verifying. It is now **isomorphic**: it uses Node's native SHA-256 when a
  synchronous `require` is available (CommonJS) and otherwise a self-contained,
  dependency-free SHA-256, so it runs unchanged in Node (CJS + ESM), browsers,
  Deno, Bun and edge runtimes. The fallback is pinned by tests to be byte-identical
  to `node:crypto` (fixed vectors + 500 random inputs) and to reconstruct the
  live anchored root. No static `node:` imports were added — the package stays
  safe to import in the browser.

### Compatibility
- Verifier-side only. No change to request signing, wire format, response
  envelopes, or any other resource. Zero new runtime dependencies. Matches
  Python SDK `pax-api` 2.5.1.

## v2.5.0 — 2026-09-26

**Auth positioning correction + API 2.6.1 compatibility notice.** Content-only release — no wire-format changes vs v2.4.0. All 61 tests unchanged.

### Compatibility
- **Compatible with** PredictAsiaX Trader Track API **v2.5.0 → v2.6.1** (69 paths / 76 operations, current REST surface at docs.predictasiax.com/openapi).
- No breaking changes since v2.2.0. All resources added in v2.3.0 / v2.4.0 remain shipped and stable in v2.5.0.

### Changed — README auth positioning
- Repositioned **Bearer `sk_live_*` as the standard path** (formerly listed as "Option 1: API Key" with `X-Api-Key`-first framing). Bearer is what 100% of standard integrations should use.
- **HMAC section demoted to enterprise-only** — clarified that HMAC signing requires ops provisioning of the signing secret and that submitting HMAC credentials without provisioning returns `401 AUTH_INVALID`. Standard integrations should not attempt HMAC.
- **OAuth 2.1 + PKCE** promoted to a proper `#2` section (was buried at `#3` "Bearer token — browser / mobile").
- Corrected package description away from "HMAC 5-header signing" as headline feature → Bearer-first framing.

### Notes on wire format (unchanged in this release)
- HMAC header prefix on-wire is still `POLY_*` — backend accepts this as a legacy alias for the canonical `PAX_*` prefix (which the docs and Portal both document as the canonical form). A future SDK release will emit `PAX_*` by default; both prefixes will be accepted server-side indefinitely for backward compat.
- `X-Api-Key` header is still emitted alongside `Authorization: Bearer` for the api-key auth path — legacy compat, no plan to remove.

### CHANGELOG gap acknowledgment
v2.3.0 and v2.4.0 shipped on npm without changelog entries. The additive resource surface accumulated in those versions (Merkle audit resource, batch orders, fee estimate — see v2.1.0 / v2.2.0 above for the surface added just before that gap) remains stable in v2.5.0.

---

## v2.2.0 — 2026-09-05

**Trust Layer — public Merkle verifier.**

### Added
- **`pax.audit`** — new resource for the public no-auth verifier surface. Any
  third party (auditor / investor / external verifier) can independently
  reconstruct the hash-chained event log + Merkle batches + R2 anchors without
  trusting the PAX API at all.
  - **`pax.audit.status()`** — live counts: total events, batches, anchored,
    anchor lag, publisher mode.
  - **`pax.audit.latestBatch()`** — most recent Merkle batch metadata.
  - **`pax.audit.getBatch(batchNum)`** — inspect any historical batch.
  - **`pax.audit.getEvent(seq)`** — inspect one event (payload, event_hash,
    prev_event_hash — full hash-chain surface).
  - **`pax.audit.getProof(seq)`** — Merkle inclusion proof (sibling hashes)
    proving the event is in its batch's `merkle_root`. Algo: OpenZeppelin
    sorted-pair sha256 — Solidity-compatible for on-chain verification.
  - **`pax.audit.getAnchor(batchNum)`** — resolve to external anchor URL
    (R2 signed payload) for out-of-band verification.
  - **`AuditResource.verifyProof(leaf, root, proof)`** — Node-side local
    verification helper.
  - **`AuditResource.verifyProofAsync(leaf, root, proof)`** — WebCrypto
    variant for browsers / edge runtimes.
- **New types**: `AuditStatus`, `AuditBatch`, `AuditEvent`, `MerkleProof`.

### Why this matters
The operational ledger now has a live public verifier: auditors can
chain-verify every fill themselves, without contacting PAX support.

## v2.1.0 — 2026-09-05
## v2.1.0 — 2026-09-05

**Batch order surface.**

### Added
- **`pax.orders.placeBatch(orders)`** — POST `/v1/orders/batch`, up to 25 orders
  per request, sequential CLOB processing, per-item results + summary.
  Batch cap env-tunable server-side (BATCH_ORDERS_MAX default 25).
- **`pax.orders.cancelBatch(orderIds)`** — DELETE `/v1/orders/batch`, up to 50
  cancels per request. Same shape as `placeBatch`.
- **`pax.fees`** namespace — new `FeesResource`:
  - **`pax.fees.estimate(params)`** — GET `/v1/fees/estimate`, pre-trade 5-actor
    split preview. Returns identical `fee` block shape as post-trade responses.
- **New types**: `BatchOrderResultItem`, `BatchCancelResultItem`, `BatchOrderSummary`,
  `BatchOrdersResult`, `BatchCancelResult`, `FeeEstimateParams`, `FeeEstimate`.
- Auto Idempotency-Key is generated for batch POST/DELETE (server middleware
  requires it globally on `/v1/*` mutations).

### Retained
- All v2.0.0 resources unchanged — batch is additive.
- Single-order `pax.orders.place` / `.cancel` continue to work; use them for
  latency-sensitive single-order flows where batch would add serialization.

## v2.0.0 — 2026-09-05
## v2.0.0 — 2026-09-05

**Aligned with PAX API v2.0.0 (`https://api.predictasiax.com/v1`).**

### Breaking changes

- **Base URL**: `production` env now targets `https://api.predictasiax.com/v1`
  (was `https://predictasiax.com/api`). Update any hardcoded `baseUrl`
  overrides.
- **Sandbox is a tier, not a separate host**: `env: "sandbox"` now resolves
  to the same canonical origin as `env: "production"`. Capability is scoped
  by the `tier` flag on the key.
- **Removed sandbox subroutes**: `pax.sandbox.faucet()`, `.reset()`, and
  `.mockOracle()` are gone (endpoints were retired). Use `pax.sandboxKeys.mint()`
  to get a `tier=self_serve` key with $10/order + $100/day notional caps —
  fills are simulated at mid-price against live orderbook state.
- **Removed types**: `FaucetResult`, `ResetResult`, `MockOracleResult`,
  `MockOracleParams`.

### Added

- **`pax.sandboxKeys`** — `POST /v1/sandbox-keys` self-serve mint. Anonymous,
  per-IP quota. Returns an `sk_live_*` key tagged `tier=self_serve` with
  `{ max_order_usdt: 10, daily_notional_usdt: 100 }` limits and 30-day expiry.
- **`pax.apply`** — Builder track applications:
  - `pax.apply.create({ track, org?, email?, url?, description? })` — 20 tracks
    supported (genesis / self_serve / rfb-* / data / app / agent / distribution
    / market / liquidity / oracle / reviewer / operator / institutional).
    Self-serve + RFB tracks auto-provision a key on submit; genesis +
    institutional queue for human review.
  - `pax.apply.retrieve(applicationCode)` — status lookup.
- **New types**: `Tier`, `TierLimits`, `SandboxKeyResult`, `ApplicationResult`,
  `ApplicationStatus`, `SandboxKeyMintParams`, `ApplyCreateParams`.
- **`SandboxKeysResource`** + **`ApplyResource`** exported at top-level for
  advanced instantiation.

### Retained

- All other resources (`pax.markets`, `pax.orders`, `pax.account`, `pax.keys`,
  `pax.templates`, `pax.grants`) — API contracts unchanged.
- HMAC signing (5-header pattern), auto Idempotency-Key
  on writes, isomorphic WebSocket, retry with backoff, error hierarchy.

## v1.1.0 — 2026-08-11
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
