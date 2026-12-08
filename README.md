# @predictasiax/api

Official TypeScript / JavaScript SDK for the PredictAsiaX API gateway (`https://api.predictasiax.com`): REST + WebSocket, Bearer or HMAC auth, and an offline verifier for the public audit log.

[![npm](https://img.shields.io/npm/v/@predictasiax/api.svg)](https://www.npmjs.com/package/@predictasiax/api)
[![docs](https://img.shields.io/badge/docs-docs.predictasiax.com-blue)](https://docs.predictasiax.com)

- **Resource-oriented.** `pax.markets.list()`, `pax.orders.place()`, `pax.account.balance()`, `pax.audit.verify()`.
- **Isomorphic.** Node 18+, Bun, Deno, Cloudflare Workers, Vercel Edge, browsers (opt-in).
- **Retries + backoff** for 429 / 5xx, respects `Retry-After`; one Idempotency-Key per call across retries.
- **Security-first.** HTTPS-only, response size cap, CRLF header guard, protected auth headers — see [SECURITY.md](./SECURITY.md).
- [Changelog](./CHANGELOG.md) — 3.0.0 is required to talk to the current gateway.

---

## Install

```bash
npm install @predictasiax/api
```

Node.js 18+ (native `fetch`). Also Bun, Deno, Cloudflare Workers, Vercel Edge, modern browsers.

---

## Quickstart

```ts
import { PaxClient } from "@predictasiax/api";

// Public endpoints need no key
const pub = new PaxClient();
console.log(await pub.audit.status());
console.log(await pub.markets.orderbook("hadjar-f1-2026"));

// Mint a sandbox key — the api_key is shown once, store it
const minted = await pub.sandboxKeys.mint({ orgName: "my-app" });

const pax = new PaxClient({ apiKey: minted.api_key });   // Authorization: Bearer sk_live_...
console.log(await pax.account.balance());
console.log(await pax.account.positions());

const order = await pax.orders.place({ marketId: "hadjar-f1-2026", side: "yes", price: "0.05", size: "20" });
```

More runnable examples: [`examples/`](./examples).

---

## Authentication

| Mode | Constructor | Sent on the wire |
|------|-------------|------------------|
| API key | `new PaxClient({ apiKey: "sk_live_..." })` | `Authorization: Bearer sk_live_...` |
| HMAC signing | `new PaxClient({ apiKey: "sk_live_...", keyId: "api_..." })` | `PAX-ADDRESS`, `PAX-TIMESTAMP`, `PAX-NONCE`, `PAX-SIGNATURE` (the key is not sent) |
| Session / OAuth | `new PaxClient({ bearerToken: "..." })` | `Authorization: Bearer ...` |
| None | `new PaxClient()` | public endpoints only |

HMAC signature, exactly as the gateway verifies it:

```text
canonical = timestamp + "\n" + nonce + "\n" + METHOD + "\n" + pathWithQuery + "\n" + body
signature = base64(HMAC-SHA256(key = the full sk_live_ key, msg = canonical))
```

`timestamp` is Unix seconds (window ±300 s), `nonce` is single-use, `pathWithQuery` includes `/v1` and the query string. The SDK re-signs every attempt, retries included. `signRequest()` and `buildCanonical()` are exported for custom transports.

`secret` / `passphrase` from 2.x are not part of the API and now throw with a migration hint.

---

## Base URL

The default is `https://api.predictasiax.com`; resource methods add `/v1/...`. A `baseUrl` ending in `/v1` is normalised, so paths never double to `/v1/v1`. Sandbox and production share the host: sandbox is a tier on the key (`tier=self_serve`) with per-order and per-day caps. WebSocket: `wss://predictasiax.com/ws`.

---

## Resources

```ts
// Markets
pax.markets.list({ category, q, limit, cursor })    // GET  /v1/markets (paginated)
pax.markets.retrieve(id)                             // GET  /v1/markets/{id}
pax.markets.categories()                             // GET  /v1/markets/categories
pax.markets.orderbook(id)                            // GET  /v1/markets/{id}/orderbook      (public)
pax.markets.priceHistory(id, { range: "7d" })        // GET  /v1/markets/{id}/price-history  (public)
pax.markets.resolution(id)                           // GET  /v1/markets/{id}/resolution     (public)
pax.markets.quote(id, { side: "yes", amount: 25 })   // GET  /v1/markets/{id}/quote          (public)
pax.markets.waitForSettlement(id, { timeoutMs })     // polls resolution until "settled"
pax.markets.create({ title, rulesText, resolutionRule, primarySourceUrl,
                     cutoffTimeMs, resolutionDeadlineMs })   // POST /v1/composer/markets
pax.templates.list()                                 // GET  /v1/markets/templates

// Orders — limit BUY of one outcome, price 0.01..0.99
pax.orders.place({ marketId, side: "yes", price, size })     // POST   /v1/orders
pax.orders.placeBatch([...])                                 // POST   /v1/orders/batch
pax.orders.list({ status, marketId, fromMs, toMs, cursor, limit })  // GET /v1/orders
pax.orders.waitForFill(placed, { marketId, timeoutMs })      // polls /v1/orders until final
pax.orders.history({ limit, cursor })                        // GET    /v1/orders/history
pax.orders.cancel(orderId)                                   // DELETE /v1/orders/{id}
pax.orders.cancelAll({ marketId })                           // POST   /v1/orders/cancel-all

// Account
pax.account.balance()      // GET /v1/balance
pax.account.portfolio()    // GET /v1/portfolio
pax.account.positions()    // GET /v1/positions

// Fees, onboarding, revenue
pax.fees.estimate({ size, price, ... })               // GET  /v1/fees/estimate
pax.sandboxKeys.mint({ orgName, contactHandle })      // POST /v1/sandbox-keys
pax.apply.create({ track, org, email })               // POST /v1/apply
pax.apply.retrieve("ba_...")                          // GET  /v1/apply/{code}
pax.settle.me({ address })                            // POST /v1/builders/me/settle
pax.grants.list()                                     // GET  /v1/grants
```

### Price, then wait

```ts
// What 25 USDT buys right now, fee included. Nothing is placed.
const q = await pax.markets.quote(marketId, { side: "yes", amount: 25 });
if (!q.fill?.filled_all) throw new Error("not enough depth");
console.log(q.fill.avg_price, q.fill.fee_usdt, q.fill.total_usdt);

const placed = await pax.orders.place({ marketId, side: "yes", price: q.fill.worst_price, size: "10" });

// Until filled, cancelled, expired or rejected (until: "any_fill" also stops at the first fill).
const { status, filledSize } = await pax.orders.waitForFill(placed, { marketId, timeoutMs: 30_000 });

// Until the market settles; timeoutMs 0 (the default) waits without a limit.
const res = await pax.markets.waitForSettlement(marketId, { signal: AbortSignal.timeout(86_400_000) });
console.log(res.settled_outcome);
```

Both waits read the result over REST; a connected `PaxWSClient` passed as `ws` to `waitForFill` only
ends the wait sooner. They throw `PaxWaitTimeoutError` (with `last`, the last state read) or
`PaxWaitAbortedError`, and keep waiting through 429, 5xx and network errors.

### Audit log verification

Every platform event is hash-chained and batched into SHA-256 Merkle trees. Verify locally:

```ts
const r = await pub.audit.verify(1866215);
// r.ok, r.checks = { event_hash, fields_match_canonical, same_event, seq_in_batch, position_in_batch, server_length_agrees, leaf_count_agrees, merkle }
// r.rootSource = "proof" | "provided"; r.independent is true only when the Merkle check ran against the
// anchored root you passed (a root that is not a 64-hex digest fails instead of falling back to the proof's root)
// r.unauthenticatedFields / r.unauthenticatedProofFields: served event / proof fields nothing verifiable
// commits to (batch_id, hash_recipe; anchor metadata such as batch.anchored_at_ms);
// identify a batch by batch_num / first_seq / last_seq

// Low level
import { AuditResource, expectedProofLength } from "@predictasiax/api";
const proof = await pub.audit.getProof(1866215);
const n = proof.batch.last_seq - proof.batch.first_seq + 1;
AuditResource.verifyProof(proof.event_hash, proof.batch.merkle_root, proof.merkle_proof, expectedProofLength(n));
AuditResource.verifyEventHash(await pub.audit.getEvent(1866215));  // sha256(prev_event_hash + canonical)
```

`verifyProof` requires the expected proof length: any other number of siblings is rejected, so an interior node cannot pass as a leaf. A root read from the same API proves internal consistency; for an independent check pass the anchored root (`pub.audit.getAnchor(batchNum)`) as `root`.

Chain continuity over a range (catches a deleted, reordered or substituted event that a single-event check cannot see):

```ts
const events = await Promise.all([100, 101, 102].map((seq) => pub.audit.getEvent(seq)));
const c = AuditResource.verifyChain(events);
// c.ok, c.breaks = [{ seq, problem: "seq_gap" | "prev_hash_mismatch" | "event_hash_invalid" | "fields_mismatch" | "duplicate_seq" | "seq_invalid" }]
```

Payload numbers are compared against `canonical` as exact decimals, so two amounts that differ only past double precision do not match.

### Webhooks (v3.5+)

```ts
import { PaxClient, constructWebhookEvent } from "@predictasiax/api";

const pax = new PaxClient({ apiKey: process.env.PAX_KEY });
const wh = await pax.webhooks.create({ appId: "app_...", url: "https://example.com/pax", events: ["deposit.credited", "settlement.credited", "app.connection.created"] });
// store wh.signing_secret now: it is shown once

// in your handler, with the raw body (express.raw):
const event = await constructWebhookEvent(req.body, req.get("X-PAX-Signature"), [process.env.PAX_WHSEC_CURRENT!, process.env.PAX_WHSEC_PREVIOUS ?? ""]);
```

### Connect a user from a bot, CLI or agent (v3.5+)

```ts
const req = await pax.connect.startDevice({ clientId: "app_...", scope: ["trade", "read_positions"] });
// show req.verification_uri_complete to the user (a link or a QR code)
const conn = await pax.connect.waitForConnection(req);          // resolves when the user approves
await pax.orders.place({ marketId: "hadjar-f1-2026", side: "yes", price: "0.05", size: "10", onBehalfOf: conn.account_ref });
```

### Public data (v3.5+, no key)

```ts
const pub = new PaxClient();
const name = "<public name>";                                     // e.g. from pub.leaderboard.traders()
await pub.traders.retrieve(name);                                  // public profile by public name
await pub.traders.trades(name, { limit: 100, side: "yes" });          // one page; next_cursor continues
for await (const t of pub.traders.iterTrades(name, { role: "maker" })) console.log(t.side, t.notional_usdt);
await pub.traders.positions(name, { sort: "pnl" });                 // summary + positions
const manifest = await pub.data.exports();                       // daily CSV.gz files
const gz = await pub.data.download("trades", manifest.files[0].date);
await pub.leaderboard.traders({ window: "weekly", dimension: "pnl" });
```

### Builder fee, price alerts, standing (v3.5+)

```ts
await pax.builderFee.retrieve();                                 // current, scheduled, limits
await pax.builderFee.schedule({ takerBps: 25, makerBps: 10 });   // takes effect after the notice period
await pax.builderFee.earnings({ days: 30 });
await pax.priceAlerts.create({ marketId: "hadjar-f1-2026", condition: "above", price: "0.10" });
await pax.builder.tierProgress();
await pax.request("GET", "/v1/markets/movers");                  // any other endpoint
```

---

## Pagination

`pax.markets.list()` returns a `PagePromise<T>` that supports three styles:

```ts
// (1) Async iterator — walks pages lazily. Best for large sets.
for await (const market of pax.markets.list({ limit: 100 })) {
  console.log(market.id);
  if (someCondition) break; // early exit, no wasted requests
}

// (2) Manual paging — full control.
let page = await pax.markets.list({ limit: 100 });
while (true) {
  for (const m of page.data) console.log(m.id);
  if (!page.hasNextPage()) break;
  page = await page.getNextPage();
}

// (3) Collect bounded — for small lists / CLIs.
const all = await pax.markets.list({ limit: 100 }).then((p) => p.collect({ limit: 5000 }));
```

---

## Request options

Every method accepts a second argument for per-request tuning:

```ts
await pax.orders.place(
  { marketId, side: "yes", price: "0.42", size: "10" },
  {
    idempotencyKey: "unique-request-id",  // sent as HTTP header, dedupes retries
    signal: controller.signal,             // AbortSignal — cancels in flight
    timeout: 5_000,                        // per-attempt timeout in ms
    maxRetries: 2,                         // override client default (5)
    headers: { "X-Correlation-ID": "abc" },
  },
);
```

Idempotency-Key is sent as a real HTTP header (`Idempotency-Key: ...`), the same convention Stripe / OpenAI use.

---

## Response access

Await gives you the unwrapped data:

```ts
const balance = await pax.account.balance();
```

If you need headers, status, or the request-id, use `.withResponse()`:

```ts
const { data, response, requestId, status, headers } =
  await pax.account.balance().withResponse();
console.log(headers.get("x-ratelimit-remaining"));
```

Or `.asResponse()` for the raw Response only:

```ts
const raw = await pax.account.balance().asResponse();
```

---

## Errors

Every non-2xx response throws a typed error. Catch specifically or blanket-catch on `PaxError`.

```ts
import {
  PaxError, PaxAuthError, PaxWrongEnvKeyError, PaxValidationError,
  PaxNotFoundError, PaxSandboxOnlyError, PaxRateLimitError,
  PaxReadOnlyModeError, PaxCircuitBreakerError, PaxServerError,
} from "@predictasiax/api";

try {
  await pax.orders.place({...});
} catch (e) {
  if (e instanceof PaxValidationError) {
    console.error("Bad input:", e.code, e.details);
  } else if (e instanceof PaxRateLimitError) {
    console.error(`Rate limited — retry after ${e.retryAfter}s`);
  } else if (e instanceof PaxError) {
    // Any PAX-side error — always has code, message, requestId, httpStatus
    console.error(`[${e.code}] ${e.message} req=${e.requestId}`);
  }
}
```

Full class hierarchy:

```
PaxError
├── PaxAuthError                (401 / 403)
│   └── PaxWrongEnvKeyError
├── PaxValidationError          (400)
├── PaxNotFoundError            (404)
│   └── PaxSandboxOnlyError
├── PaxConflictError            (409)
├── PaxRateLimitError           (429 — carries .retryAfter)
├── PaxServerError              (5xx)
├── PaxReadOnlyModeError        (503, not retried)
└── PaxCircuitBreakerError      (503, not retried)
```

### Retry policy

- `429`: respects `Retry-After` header, otherwise full-jitter exponential backoff.
- `500 / 502 / 504`: exponential backoff, up to `maxRetries` attempts.
- `503 READ_ONLY_MODE` and `503 CIRCUIT_BREAKER_OPEN`: **not retried** — the server is asking you to back off.
- All 4xx except 429: not retried.
- `AbortError` / `TimeoutError`: not retried.

Tune with `maxRetries` on either the client or per-request.

---

## WebSocket

```ts
import { PaxWSClient } from "@predictasiax/api";

const ws = new PaxWSClient({
  apiKey: process.env.PAX_API_KEY!,       // used over HTTPS only, never sent on the socket
  subscribeOnConnect: ["fast_tick", "trade_executed"],
});

ws.on("fast_tick", (e) => { /* ... */ });
ws.on("user_orders_update", (e) => { /* your account's order events */ });
ws.on("trade_executed", (e) => { /* ... */ });
ws.onError((err) => console.error(err));

await ws.connect();            // resolves on OPEN

ws.subscribe(["market_updated"]);   // dynamic subscription
// The SDK remembers this — resent automatically after any reconnect.

process.on("SIGINT", () => ws.close());
```

Signing in: before every connect and reconnect the client calls `POST /v1/ws/token`
(scope `orders:read`) and sends the single-use token in `AUTH`; the socket is then bound
to the account your credential trades as. With an HMAC key or OAuth token, pass
`tokenProvider: async () => (await pax.account.wsToken()).token` instead of `apiKey`.

Features:
- Auto-reconnect with full-jitter exponential backoff (1–60 s configurable)
- Subscriptions are remembered locally and resent on every reconnect
- AUTH + LOCALE re-issued on reconnect before subscriptions
- JSON heartbeat (`{"type":"ping"}`) every 25 s
- A refused (`auth_denied`) or revoked (`force_logout`) sign-in reaches `onError` with code `WS_AUTH_DENIED` / `WS_FORCE_LOGOUT`
- `apiBaseUrl` must be `https://` (cleartext only for a loopback host) and may not carry credentials
- Isomorphic — native `WebSocket` in browsers / Deno / Bun / Edge, `ws` package in Node

---

## Runtime support

| Runtime               | REST | WebSocket | Notes                              |
|-----------------------|:----:|:---------:|-------------------------------------|
| Node.js 18+           | Yes  | Yes       | Uses `node:crypto` + `ws` package.  |
| Bun 1.0+              | Yes  | Yes       | Native fetch + WebSocket.           |
| Deno                  | Yes  | Yes       | Import via `npm:@predictasiax/api`. |
| Cloudflare Workers    | Yes  | Yes       | Uses WebCrypto + native WebSocket.  |
| Vercel Edge Runtime   | Yes  | Yes       | Same as CF Workers.                 |
| Modern browsers       | Opt-in | Yes     | Requires `dangerouslyAllowBrowser: true` — server keys should not ship to end-users. |

Inject a custom `fetch` for proxies or non-standard runtimes:

```ts
const pax = new PaxClient({
  apiKey: "sk_live_...",
  fetch: myCustomFetch,
  fetchOptions: { dispatcher: proxyAgent },
});
```

---

## TypeScript

TypeScript 5.0+ recommended; full `.d.ts` files ship with the package. Audit types (`AuditEvent`, `MerkleProof`, `AuditBatch`, `AuditAnchor`, `AuditVerification`) are exported.

---

## Security

The SDK carries API keys and signs real-money trades — full threat model and guarantees live in [SECURITY.md](./SECURITY.md). Highlights:

- **HTTPS-only** — `http://` is rejected on non-loopback hosts; `redirect: manual` refuses server-initiated downgrades.
- **Auto Idempotency-Key** on every POST / PUT / PATCH / DELETE — same key reused across retries; `orders.place` also fixes `client_order_id` before the first attempt.
- **Response size cap** (10 MB default) — bounded read, guards against unbounded streams from a compromised server or MITM.
- **CRLF header-injection guard** — `\r` / `\n` in caller-supplied header names or values throws before the request leaves the SDK.
- **`Cache-Control: no-store`** on every request — intermediary caches can't retain authenticated responses; callers cannot override.
- **`clockOffsetMs`** — compensate for a drifted local clock without weakening the HMAC ±300 s window.
- **Zero hardcoded credentials.** No env-var URL override, no auto-loading of `PAX_API_KEY` — callers pass credentials explicitly, closing off supply-chain hijack via a malicious dependency setting `process.env`.
- **Browser opt-in guard.** Constructor throws in a browser unless `dangerouslyAllowBrowser: true` — server-side keys never accidentally ship to end-users.

Report vulnerabilities as described in <https://predictasiax.com/.well-known/security.txt> — never open a public issue.

---

## Documentation

- Full API reference: <https://docs.predictasiax.com>
- OpenAPI spec: <https://docs.predictasiax.com/downloads/openapi.json>
- AsyncAPI spec: <https://docs.predictasiax.com/downloads/asyncapi.json>
- Developer portal: <https://predictasiax.com/developer>

---

## Support

Questions and bug reports: <mailto:support@predictasiax.com>.

## License

MIT © PredictAsiaX
