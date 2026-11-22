# Security policy

This SDK is used to sign and submit real-money trading requests. Security is treated as a first-order feature, not a checkbox.

## Reporting a vulnerability

**Do NOT open a public GitHub issue for security reports.** Instead:

- Email: **support@predictasiax.com**, encrypted with <https://predictasiax.com/pgp-key.txt>
- Policy (scope, severity, payout terms): <https://docs.predictasiax.com/security>
- Contact file: <https://predictasiax.com/.well-known/security.txt>
- Expected response: acknowledgement within 24 h, patched release within 7 days for critical, 30 days for high.

## Threat model

The SDK's job is to sign and dispatch requests on behalf of a caller with API credentials. It is trusted with:

- **API key** (`sk_test_*` / `sk_live_*`) — sent as `Authorization: Bearer`, or (with `keyId`) used only as the HMAC signing key and never sent.
- **Bearer token** — sent verbatim as `Authorization`.

The SDK is **not** trusted with:

- Server-side authorization decisions — that's the API server's job.
- Detecting phishing / social-engineered key theft — that's the operator's job.
- Enforcing per-user rate limits — that's the API server's job.

## Guarantees provided

Every hardening below is covered by tests in `tests/security.test.ts`.

### Transport

- **HTTPS-only enforcement.** Constructor rejects `http://` unless the host is `localhost` / `127.0.0.1` / `::1`. An explicit `allowInsecureHttp: true` opt-out exists for lab environments but is disabled by default.
- **`redirect: manual`** on every fetch call. Server-initiated redirects are refused — this prevents an upstream downgrade to HTTP or a cross-origin re-target from silently succeeding.
- **`Cache-Control: no-store`** on every request. Blocks intermediary caches (browser, corporate proxy, CDN) from retaining authenticated responses. Callers cannot override this header.

### Authentication

- **HMAC signing** sends `PAX-ADDRESS` / `PAX-TIMESTAMP` / `PAX-NONCE` / `PAX-SIGNATURE`; the signature binds timestamp, nonce, method, path+query and body. The gateway enforces ±300 s and single-use nonces; the SDK re-signs every attempt. `clockOffsetMs` compensates for a drifted clock.
- **Isomorphic crypto.** In Node the SDK uses `node:crypto`; on browser / Cloudflare Workers / Vercel Edge / Deno it falls back to WebCrypto (`subtle.sign`). Both paths are byte-for-byte identical.
- **Auth headers are protected.** Any user-supplied `headers` object cannot override `Authorization`, the `PAX-*` / `POLY-*` signing headers, `Idempotency-Key`, or `Cache-Control`.

### Request integrity

- **Idempotency-Key auto-generation** on every POST / PUT / PATCH / DELETE — a fresh UUID (from `crypto.randomUUID`) is generated once per logical call and reused across every retry. This prevents double-executed orders on network flakiness. Opt-out per-call with `idempotencyKey: null` or globally with `autoIdempotency: false`.
- **CR / LF / NUL injection guard** on all user-supplied header names and values — trying to smuggle a fake header via `\r\n` throws before the request leaves the SDK.
- **Idempotency-Key sent as HTTP header, not body** — Stripe / OpenAI convention. Guarantees the server dedupes on the wire regardless of body encoding.

### Response handling

- **Response body size cap** — 10 MB default (`maxResponseBytes`). Guards against unbounded reads from a compromised server or MITM stream. Both `Content-Length` announcement and streamed chunks are checked; overflow raises a `PaxError` with `code: RESPONSE_TOO_LARGE` before the payload is parsed.
- **JSON parse errors are surfaced as `MALFORMED_RESPONSE`** rather than crashing the caller.
- **No prototype pollution.** Parsed JSON is only ever read via property access; never spread into class prototypes or `Object.assign`ed into shared objects.

### Retry / abort

- **AbortError / TimeoutError are not retried.** A user-cancelled request stops immediately rather than looping on a signal that will never clear.
- **`READ_ONLY_MODE` / `CIRCUIT_BREAKER_OPEN` are not retried** — the server has explicitly asked for a backoff.
- **Full-jitter exponential backoff** on retriable statuses to avoid thundering-herd behaviour after an incident.
- **Timeout signals cleanup** on completion (`clearTimeout` + `removeEventListener`) so cancelled requests don't leak listeners.

### Browser environment

- **Browser bootstrap guard.** Constructor throws in a browser environment unless `dangerouslyAllowBrowser: true` is set explicitly. Server-side keys should not ship in bundled front-end code; the opt-in name makes accidental exposure impossible.
- **`ws` package is an optional peer dependency** — browser bundlers can tree-shake it. Runtime code prefers the native `WebSocket`.

## What the SDK deliberately does not do

- **No env-var URL override.** The base URL is fixed to what the constructor receives. This blocks a supply-chain attack where a malicious dependency sets `process.env.PAX_BASE_URL="http://attacker.example.com"` and hijacks every request.
- **No auto-loading of `PAX_API_KEY` / `PAX_SECRET` from environment.** Callers must pass credentials explicitly.
- **No credentials in logs.** The SDK never logs keys, secrets, tokens, HMAC signatures, or Idempotency-Keys. `PaxError.toString()` includes only `code`, `message`, `requestId`, `httpStatus`.
- **No trust in server-provided URLs.** The SDK does not follow `Link` headers, `Location` headers, or any other server-suggested URL for the next request. Pagination cursors are opaque tokens sent back to the same endpoint.

## Handling secrets in your own code

The SDK stores your API key as a string field on the client instance. JavaScript strings are immutable and cannot be zeroed. To minimise exposure:

- Keep the client instance's lifetime bounded — don't cache it beyond what you need.
- Never log the constructor options object (`opts`) or the client instance verbatim.
- Store secrets in a secret manager (AWS Secrets Manager / GCP Secret Manager / HashiCorp Vault) and fetch them lazily rather than shipping them in code or `.env` files committed to git.
- Rotate keys regularly via `pax.keys.create()` + `pax.keys.revoke()`.

## Verifying a release

Every release on npm is signed. To verify:

```bash
npm audit signatures @predictasiax/api
```

Release provenance (SLSA / npm attestations) is published for tags `v1.0.0+`.

## Supported versions

Only the latest minor version of the current major release receives security patches. Older releases stop receiving patches after the next minor is out.
