# @predictasiax/api

Official TypeScript / JavaScript SDK for the **PredictAsiaX Trader Track API** — Web3-native prediction markets, REST + WebSocket, Bearer `sk_live_*` auth (HMAC 5-header available for enterprise-provisioned partners), deterministic market IDs, envelope response, public Merkle audit chain.

[![npm](https://img.shields.io/npm/v/@predictasiax/api.svg)](https://www.npmjs.com/package/@predictasiax/api)
[![docs](https://img.shields.io/badge/docs-docs.predictasiax.com-blue)](https://docs.predictasiax.com)

- **Fully typed.** Every response is a real TypeScript type — no `data as any`.
- **Resource-oriented.** `pax.markets.list()`, `pax.orders.place()`, `pax.account.retrieve()`.
- **Auto-pagination.** `for await (const m of pax.markets.list())` — the SDK walks pages for you.
- **Isomorphic.** Node 18+, Bun, Deno, Cloudflare Workers, Vercel Edge, browsers.
- **Retries + backoff** built-in for 429 / 5xx, respects `Retry-After`.
- **AbortSignal, timeout, idempotency-key** on every method.
- **Security-first.** HTTPS-only, auto-idempotency for real trading, response size cap, CRLF header guard, no hardcoded credentials — full posture in [SECURITY.md](./SECURITY.md).

---

## Install

```bash
npm install @predictasiax/api
# or
pnpm add @predictasiax/api
# or
bun add @predictasiax/api
```

Node.js **≥ 18** required (native `fetch`). Also works in Bun 1.0+, Deno, Cloudflare Workers, Vercel Edge, and modern browsers.

---

## Quickstart

```ts
import { PaxClient } from "@predictasiax/api";

// 1. Mint an anonymous sandbox key (30 sec, no email, tier=self_serve)
const bootstrap = new PaxClient({ apiKey: "anonymous" });
const key = await bootstrap.sandboxKeys.mint({ orgName: "my-app" });
console.log("Save this once:", key.api_key);  // sk_live_...

// 2. Use the key
const pax = new PaxClient({ apiKey: key.api_key });

// Discovery
const templates = await pax.templates.list({ category: "crypto", marketType: "fast" });
const markets = await pax.markets.list({ category: "crypto", limit: 5 });

// Trade (capped at $10/order + $100/day on self_serve tier)
const order = await pax.orders.place({
  marketId: markets.data[0].id,
  outcomeId: markets.data[0].outcomes[0].id,
  side: "buy",
  orderType: "market",
  size: "10",
});
console.log("Filled:", order.id, order.avg_fill_price);
```

More runnable examples: [`examples/`](./examples).

---

## Authentication

Three modes, auto-detected from your constructor arguments. **Bearer `sk_live_*` is the standard path for the vast majority of integrations** — read-only aggregators, creator profiles, automated trading, agent frameworks. HMAC 5-header signing is available to enterprise-provisioned partners (contact ops for the signing secret); it is not required for standard use.

### 1. Bearer `sk_live_*` (standard — start here)

The canonical path. Capability is scoped by the `tier` flag on the key
(`self_serve` for sandbox testing with $10/$100 caps; `read_live` /
`trade_capped` / `trade_full` / `genesis` / `partner` for production).

```ts
const pax = new PaxClient({ apiKey: "sk_live_..." });
```

Sent as `Authorization: Bearer sk_live_...` header (the legacy `X-Api-Key`
header is still accepted for backward compat). Tier-mismatched operations
reject with `PaxWrongEnvKeyError`.

### 2. OAuth 2.1 bearer token (hosted apps on behalf of a PAX user)

Session-based, obtained via `connect.predictasiax.com` OAuth 2.1 + PKCE S256.
Use for third-party apps acting on behalf of an end user.

```ts
const pax = new PaxClient({ bearerToken: "eyJ...", env: "production" });
```

Sent as `Authorization: Bearer <token>` header — same wire path as the
`sk_live_*` bearer, differentiated by token format.

### 3. HMAC 5-header (enterprise / ops-provisioned)

Reserved for enterprise partners who need per-request replay guards on top of
the transport-layer HTTPS. Requires ops provisioning of the HMAC signing
secret into the server's KV store; any HMAC-shaped credential submitted
without provisioning returns `401 AUTH_INVALID` with a directive to use
Bearer. Not required for standard integrations.

```ts
const pax = new PaxClient({
  apiKey: "sk_live_ABC",
  secret: "your-64-char-secret",     // provisioned by ops
  passphrase: "your-passphrase",     // provisioned by ops
  env: "production",
});
```

Signed with the 5-header pattern. Canonical header prefix is `PAX_*`
(`PAX_ACCESS_KEY` / `PAX_TIMESTAMP` / `PAX_PASSPHRASE` / `PAX_SIGNATURE`);
the legacy `POLY_*` prefix is still accepted server-side for backward compat
and is the format this SDK currently emits — a `PAX_*`-emitting client is
planned in a future SDK release. Server accepts ±30 s clock skew — sync your
machine via NTP.

---

## Environments

All `env` values resolve to the same canonical origin — sandbox is a *tier*
on the production API (`tier=self_serve` on the key), not a separate host.
This lets you promote a sandbox integration to production by upgrading the
key's tier — no code changes, no host switch.

| `env`                    | Base URL                              |
|--------------------------|---------------------------------------|
| `production` (default)   | `https://api.predictasiax.com/v1`     |
| `sandbox`                | `https://api.predictasiax.com/v1`     |

Override completely with `baseUrl`. WebSocket: `wss://predictasiax.com/ws`
for every env.

Sandbox tier (`tier=self_serve`) enforces:
- `$10` per-order notional cap
- `$100` daily notional cap
- Simulated fills at mid-price against live orderbook state
- Same auth, same endpoints, same envelope shape as production
- 30-day key expiry, refreshable via `pax.sandboxKeys.mint()`
- 10× higher rate limits, 90-day key expiry

---

## Resources

Every REST endpoint lives on a resource object:

```ts
pax.markets      // discovery, candles, orderbook, public trades, creation
pax.templates    // parameterized market blueprints
pax.orders       // place / cancel / list your orders
pax.account      // balances, positions, your trade history
pax.keys         // programmatic key management
pax.sandbox      // faucet, reset, mock oracle
pax.health()     // top-level health check
```

<details>
<summary><strong>Markets</strong></summary>

```ts
// List — paginated, iterable
for await (const m of pax.markets.list({ category: "crypto", status: "open" })) { ... }

// Single market
const market = await pax.markets.retrieve("m_abc");

// Create from template
const created = await pax.markets.create({
  templateId: "crypto_price_binary_60s",
  params: { asset: "BTC", strike_pct: 0.5 },
});

// Candles
const candles = await pax.markets.candles("m_abc", {
  outcomeId: "yes", interval: "1m", limit: 500,
});

// Orderbook L2
const book = await pax.markets.orderbook("m_abc", { outcomeId: "yes", depth: 20 });

// Public trade tape
for await (const t of pax.markets.trades("m_abc", { limit: 100 })) { ... }
```
</details>

<details>
<summary><strong>Orders + Account</strong></summary>

```ts
// Market order — fills immediately
const filled = await pax.orders.place({
  marketId: "m_abc", outcomeId: "yes",
  side: "buy", orderType: "market", size: "10",
}, { idempotencyKey: "ord-2026-08-10-abc" });

// Limit order — GTC unless overridden
const resting = await pax.orders.place({
  marketId: "m_abc", outcomeId: "yes",
  side: "buy", orderType: "limit", size: "10", price: "0.42",
  timeInForce: "GTC",
});

await pax.orders.cancel(resting.id);

// Your orders + trades — paginated
for await (const o of pax.orders.list({ status: "open" })) { ... }
for await (const t of pax.account.trades({ limit: 100 })) { ... }

// Balances + positions
const account = await pax.account.retrieve();
const positions = await pax.account.positions();
```
</details>

<details>
<summary><strong>Keys + Sandbox</strong></summary>

```ts
// Create a new key — secret is only returned here, store it now
const { id, secret, scopes } = await pax.keys.create({
  name: "trader-bot", scopes: ["read", "trade"],
});

await pax.keys.list();
await pax.keys.revoke(id);

// Sandbox mint + Builder applications (anonymous, no auth required)
const key = await pax.sandboxKeys.mint({ orgName: "my-app" });
console.log("sk_live_ tier=self_serve:", key.api_key);  // shown ONCE

const app = await pax.apply.create({ track: "rfb-telegram-bot", org: "my-team" });
if (app.auto_provisioned) console.log("Auto-approved:", app.api_key);
else                      console.log("Pending review, code:", app.application_code);

const status = await pax.apply.retrieve(app.application_code);
```
</details>

---

## Pagination

Every `list` method returns a `PagePromise<T>` that supports **three** ergonomic styles:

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
  { marketId, outcomeId, side: "buy", orderType: "market", size: "10" },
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
const account = await pax.account.retrieve();
console.log(account.balances);
```

If you need headers, status, or the request-id, use `.withResponse()`:

```ts
const { data, response, requestId, status, headers } =
  await pax.account.retrieve().withResponse();
console.log(headers.get("x-ratelimit-remaining"));
```

Or `.asResponse()` for the raw Response only:

```ts
const raw = await pax.account.retrieve().asResponse();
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
  apiKey: process.env.PAX_API_KEY!,
  subscribeOnConnect: ["fast_tick", "trade_executed", "account"],
});

ws.on("fast_tick", (e) => { /* ... */ });
ws.on("trade_executed", (e) => { /* ... */ });
ws.onError((err) => console.error(err));

await ws.connect();            // resolves on OPEN

ws.subscribe(["market_updated"]);   // dynamic subscription
// The SDK remembers this — resent automatically after any reconnect.

process.on("SIGINT", () => ws.close());
```

Features:
- Auto-reconnect with full-jitter exponential backoff (1–60 s configurable)
- Subscriptions are remembered locally and resent on every reconnect
- AUTH + LOCALE re-issued on reconnect before subscriptions
- JSON heartbeat every 25 s
- Isomorphic — native `WebSocket` in browsers / Deno / Bun / Edge, `ws` package in Node

---

## Runtime support

| Runtime               | REST | WebSocket | Notes                              |
|-----------------------|:----:|:---------:|-------------------------------------|
| Node.js 18+           | ✅   | ✅        | Uses `node:crypto` + `ws` package.  |
| Bun 1.0+              | ✅   | ✅        | Native fetch + WebSocket.           |
| Deno                  | ✅   | ✅        | Import via `npm:@predictasiax/api`. |
| Cloudflare Workers    | ✅   | ✅        | Uses WebCrypto + native WebSocket.  |
| Vercel Edge Runtime   | ✅   | ✅        | Same as CF Workers.                 |
| Modern browsers       | ⚠️   | ✅        | Requires `dangerouslyAllowBrowser: true` — server keys should not ship to end-users. |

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

TypeScript **≥ 5.0** recommended. The SDK ships full `.d.ts` files. Every response type is exported:

```ts
import type {
  Market, Order, Trade, Candle, Orderbook, Account, Position,
  MarketTemplate, ApiKey, FaucetResult, HealthStatus,
} from "@predictasiax/api";
```

---

## Security

The SDK carries HMAC secrets and signs real-money trades — full threat model and guarantees live in [SECURITY.md](./SECURITY.md). Highlights:

- **HTTPS-only** — `http://` is rejected on non-loopback hosts; `redirect: manual` refuses server-initiated downgrades.
- **Auto Idempotency-Key** on every POST / PUT / PATCH — same key reused across retries, so a timed-out order is never placed twice.
- **Response size cap** (10 MB default) — bounded read, guards against unbounded streams from a compromised server or MITM.
- **CRLF header-injection guard** — `\r` / `\n` in caller-supplied header names or values throws before the request leaves the SDK.
- **`Cache-Control: no-store`** on every request — intermediary caches can't retain authenticated responses; callers cannot override.
- **`clockOffsetMs`** — compensate for a drifted local clock without weakening the HMAC ±30 s window.
- **Zero hardcoded credentials.** No env-var URL override, no auto-loading of `PAX_API_KEY` / `PAX_SECRET` — callers pass credentials explicitly, closing off supply-chain hijack via a malicious dependency setting `process.env`.
- **Browser opt-in guard.** Constructor throws in a browser unless `dangerouslyAllowBrowser: true` — server-side keys never accidentally ship to end-users.

Report vulnerabilities to **security@predictasiax.com** — never open a public issue.

---

## Documentation

- Full API reference: <https://docs.predictasiax.com>
- OpenAPI spec: <https://docs.predictasiax.com/downloads/openapi.json>
- AsyncAPI spec: <https://docs.predictasiax.com/downloads/asyncapi.json>
- Developer portal: <https://predictasiax.com/developer>

---

## Contributing

Issues + PRs welcome at <https://github.com/predictasiax/pax-typescript-sdk>.

```bash
git clone https://github.com/predictasiax/pax-typescript-sdk
cd pax-typescript-sdk
npm install
npm test
npm run build
```

---

## License

MIT © PredictAsiaX
