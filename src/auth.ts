/**
 * HMAC signing helpers — 5-header pattern with PAX-ADDRESS, PAX-TIMESTAMP, PAX-NONCE, PAX-SIGNATURE plus Content-Type.
 *
 * Signature construction:
 *     message   = timestamp_ms + method_upper + path_with_query + body
 *     signature = base64(HMAC-SHA256(secret, message))
 *
 * Headers sent:
 *     POLY_ACCESS_KEY: <key_id>
 *     POLY_TIMESTAMP:  <ms epoch>
 *     POLY_PASSPHRASE: <passphrase>
 *     POLY_SIGNATURE:  <base64 sig>
 *
 * Server rejects with 401 INVALID_SIGNATURE if timestamp is more than
 * ±30 seconds from server clock — sync your machine via NTP.
 *
 * Runtime support:
 *   - Node.js 18+ / Bun / Deno   → node:crypto (via createHmac)
 *   - Browser / Cloudflare Workers / Vercel Edge → WebCrypto (subtle.sign)
 *
 * `signRequest` is async because WebCrypto's subtle.sign is async.
 */

export interface HmacHeaders {
  POLY_ACCESS_KEY: string;
  POLY_TIMESTAMP: string;
  POLY_PASSPHRASE: string;
  POLY_SIGNATURE: string;
}

export interface SignInput {
  method: string;
  path: string;
  body: string;
  keyId: string;
  secret: string;
  passphrase: string;
  timestampMs?: number;
}

/** Return the canonical signing message (exposed for debugging). */
export function buildMessage(method: string, path: string, body: string, timestampMs: number): string {
  return `${timestampMs}${method.toUpperCase()}${path}${body || ""}`;
}

// ── Runtime detection ───────────────────────────────────────────────────────
type NodeCrypto = { createHmac: (algo: string, key: string) => { update(m: string): { digest(enc: string): string } } };
let _nodeCrypto: NodeCrypto | null = null;
let _cryptoLoadAttempted = false;

async function loadNodeCrypto(): Promise<NodeCrypto | null> {
  if (_cryptoLoadAttempted) return _nodeCrypto;
  _cryptoLoadAttempted = true;
  try {
    // Dynamic import so bundlers targeting the browser can tree-shake this out.
    const mod = await import("node:crypto");
    _nodeCrypto = { createHmac: mod.createHmac as NodeCrypto["createHmac"] };
    return _nodeCrypto;
  } catch {
    return null;
  }
}

function hasSubtleCrypto(): boolean {
  return typeof globalThis.crypto?.subtle?.sign === "function";
}

// ── WebCrypto path ──────────────────────────────────────────────────────────
async function signWithWebCrypto(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await globalThis.crypto.subtle.sign("HMAC", key, enc.encode(message));
  return arrayBufferToBase64(sig);
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  // Prefer Buffer where available (Node), otherwise btoa in browsers.
  if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("base64");
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return globalThis.btoa(bin);
}

// ── Node crypto path ────────────────────────────────────────────────────────
async function signWithNodeCrypto(secret: string, message: string): Promise<string> {
  const nc = await loadNodeCrypto();
  if (!nc) throw new Error("No HMAC backend — neither node:crypto nor WebCrypto available in this runtime");
  return nc.createHmac("sha256", secret).update(message).digest("base64");
}

// ── Public API ──────────────────────────────────────────────────────────────
/**
 * Sign a PAX request. Returns the four POLY_* headers.
 *
 * On Node this uses `node:crypto`; on browser / edge runtimes it falls back
 * to WebCrypto. Both paths are byte-for-byte identical because HMAC-SHA256
 * is deterministic.
 */
export async function signRequest(input: SignInput): Promise<HmacHeaders> {
  const ts = String(input.timestampMs ?? Date.now());
  const methodUpper = input.method.toUpperCase();
  const message = ts + methodUpper + input.path + (input.body || "");
  const signature = hasSubtleCrypto()
    ? await signWithWebCrypto(input.secret, message)
    : await signWithNodeCrypto(input.secret, message);
  return {
    POLY_ACCESS_KEY: input.keyId,
    POLY_TIMESTAMP: ts,
    POLY_PASSPHRASE: input.passphrase,
    POLY_SIGNATURE: signature,
  };
}
