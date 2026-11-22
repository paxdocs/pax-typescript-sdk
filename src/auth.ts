/**
 * HMAC request signing for the PAX API gateway (https://api.predictasiax.com).
 *
 * What the gateway verifies:
 *
 *     canonical = timestamp + "\n" + nonce + "\n" + METHOD + "\n" + pathWithQuery + "\n" + body
 *     signature = base64(HMAC-SHA256(key = apiKey, msg = canonical))
 *
 *     PAX-ADDRESS:   <key id, e.g. api_0123456789ab>
 *     PAX-TIMESTAMP: <unix seconds>          accepted window: ±300 s
 *     PAX-NONCE:     <random, single use>    remembered for 600 s per key
 *     PAX-SIGNATURE: <base64 signature>
 *
 * `apiKey` is the full `sk_live_...` string shown once at mint time; the key
 * itself is never sent. `pathWithQuery` includes `/v1` and the query string.
 * Sign every attempt afresh (new timestamp + nonce), retries included.
 *
 * Runtime: WebCrypto when available (browsers, edge, Node 18+), else node:crypto.
 */

export interface HmacHeaders {
  "PAX-ADDRESS": string;
  "PAX-TIMESTAMP": string;
  "PAX-NONCE": string;
  "PAX-SIGNATURE": string;
}

export interface SignInput {
  method: string;
  /** Path including `/v1` and the query string, exactly as sent. */
  pathWithQuery: string;
  /** Raw body exactly as sent ("" when there is none). */
  body: string;
  /** Key id (`api_...`), sent as PAX-ADDRESS. */
  keyId: string;
  /** Full `sk_live_...` key, used as the HMAC key. */
  apiKey: string;
  /** Unix seconds override (tests only). */
  timestampSec?: number;
  /** Nonce override (tests only). Never reuse a nonce. */
  nonce?: string;
}

/** Return the exact string the gateway signs (exposed for debugging). */
export function buildCanonical(
  timestamp: string | number,
  nonce: string,
  method: string,
  pathWithQuery: string,
  body: string,
): string {
  return [String(timestamp), nonce, method.toUpperCase(), pathWithQuery, body || ""].join("\n");
}

function randomNonce(): string {
  const g = globalThis.crypto;
  if (g && typeof g.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    g.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  throw new Error("No secure random source available for the HMAC nonce");
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("base64");
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return globalThis.btoa(bin);
}

async function hmacSha256Base64(key: string, message: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof subtle.sign === "function") {
    const enc = new TextEncoder();
    const k = await subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return arrayBufferToBase64(await subtle.sign("HMAC", k, enc.encode(message)));
  }
  const mod = await import("node:crypto");
  return mod.createHmac("sha256", key).update(message).digest("base64");
}

/** Build the four PAX-* headers for one request attempt. */
export async function signRequest(input: SignInput): Promise<HmacHeaders> {
  if (!input.keyId || !input.apiKey) {
    throw new Error("HMAC signing needs both keyId (api_...) and apiKey (sk_live_...)");
  }
  const ts = String(Math.floor(input.timestampSec ?? Date.now() / 1000));
  const nonce = input.nonce ?? randomNonce();
  const canonical = buildCanonical(ts, nonce, input.method, input.pathWithQuery, input.body);
  return {
    "PAX-ADDRESS": input.keyId,
    "PAX-TIMESTAMP": ts,
    "PAX-NONCE": nonce,
    "PAX-SIGNATURE": await hmacSha256Base64(input.apiKey, canonical),
  };
}
