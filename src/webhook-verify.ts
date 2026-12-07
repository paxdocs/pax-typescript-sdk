/**
 * Webhook signature verification (v3.5.0).
 *
 * Every delivery carries `X-PAX-Signature: t=<unix_ms>,v1=<hex>[,v1=<hex>]`. Each v1 is
 * HMAC-SHA256(secret, `${t}.${raw_body}`) in lowercase hex. For 24h after a secret rotation the
 * header carries two v1 values (new and previous secret); one match is enough.
 * See https://docs.predictasiax.com/webhook-signing.
 *
 * Pass the raw request body exactly as received (a string or bytes), never re-serialized JSON.
 *
 * @example
 *     import { verifyWebhookSignature, constructWebhookEvent } from "@predictasiax/api";
 *
 *     app.post("/pax", express.raw({ type: "application/json" }), async (req, res) => {
 *       const event = await constructWebhookEvent(req.body, req.get("X-PAX-Signature"), [process.env.PAX_WHSEC!]);
 *       // event.event_type, event.data ...
 *       res.sendStatus(200);
 *     });
 */

export interface VerifyWebhookOptions {
  /** Largest accepted |now - t| in ms. Default 300000 (5 minutes). */
  toleranceMs?: number;
  /** Clock override (epoch ms), for tests. */
  nowMs?: number;
}

export class PaxWebhookSignatureError extends Error {
  readonly code = "WEBHOOK_SIGNATURE_INVALID";
  constructor(message: string) {
    super(message);
    this.name = "PaxWebhookSignatureError";
  }
}

const DEFAULT_TOLERANCE_MS = 5 * 60 * 1000;

function toBytes(body: string | Uint8Array | ArrayBuffer): Uint8Array {
  if (typeof body === "string") return new TextEncoder().encode(body);
  if (body instanceof Uint8Array) return body;
  return new Uint8Array(body);
}

function hex(buf: ArrayBuffer | Uint8Array): string {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, "0");
  return s;
}

async function hmacHex(secret: string, message: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof subtle.sign === "function") {
    const k = await subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return hex(await subtle.sign("HMAC", k, message as unknown as ArrayBuffer));
  }
  const mod = await import("node:crypto");
  return mod.createHmac("sha256", secret).update(message).digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Parse the header into its timestamp and v1 signatures. Null when malformed. */
export function parseWebhookSignatureHeader(header: string | null | undefined): { t: number; v1: string[] } | null {
  if (!header || typeof header !== "string") return null;
  let t: string | null = null;
  const v1: string[] = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === "t") t = v;
    else if (k === "v1" && /^[0-9a-f]{64}$/.test(v)) v1.push(v);
  }
  if (!t || !/^[0-9]{1,16}$/.test(t) || !v1.length) return null;
  return { t: Number(t), v1 };
}

/**
 * True when one v1 signature in `header` matches one of `secrets` over the raw body and the
 * timestamp is within tolerance. Never throws on malformed input.
 */
export async function verifyWebhookSignature(
  rawBody: string | Uint8Array | ArrayBuffer,
  header: string | null | undefined,
  secrets: string | string[],
  opts: VerifyWebhookOptions = {},
): Promise<boolean> {
  const p = parseWebhookSignatureHeader(header);
  if (!p) return false;
  const tol = opts.toleranceMs ?? DEFAULT_TOLERANCE_MS;
  const now = opts.nowMs ?? Date.now();
  if (Math.abs(now - p.t) > tol) return false;
  const list = (Array.isArray(secrets) ? secrets : [secrets]).filter((s) => typeof s === "string" && s.length > 0);
  if (!list.length) return false;
  const body = toBytes(rawBody);
  const prefix = new TextEncoder().encode(String(p.t) + ".");
  const msg = new Uint8Array(prefix.length + body.length);
  msg.set(prefix, 0);
  msg.set(body, prefix.length);
  for (const s of list) {
    const want = await hmacHex(s, msg);
    for (const got of p.v1) if (safeEqual(want, got)) return true;
  }
  return false;
}

/** A delivered event. `data` depends on `event_type` (see the webhook event catalog). */
export interface WebhookEvent {
  event_id: string;
  event_type: string;
  created_at_ms: number;
  /** true for deliveries sent with POST /v1/webhooks/{id}/test. */
  is_test_event: boolean;
  data: Record<string, unknown>;
  [k: string]: unknown;
}

/** Verify, then parse. Throws PaxWebhookSignatureError when the signature does not verify. */
export async function constructWebhookEvent(
  rawBody: string | Uint8Array | ArrayBuffer,
  header: string | null | undefined,
  secrets: string | string[],
  opts: VerifyWebhookOptions = {},
): Promise<WebhookEvent> {
  if (!(await verifyWebhookSignature(rawBody, header, secrets, opts))) {
    throw new PaxWebhookSignatureError("X-PAX-Signature did not verify (wrong secret, altered body or stale timestamp)");
  }
  const text = typeof rawBody === "string" ? rawBody : new TextDecoder().decode(toBytes(rawBody));
  return JSON.parse(text) as WebhookEvent;
}
