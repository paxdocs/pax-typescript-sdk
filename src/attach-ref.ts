/**
 * attach-ref.ts — Wave-2b (2026-09-08)
 *
 * Reads a builder referral code from the current URL's `?ref=` (or configured)
 * query parameter, persists it in cookie / localStorage / memory, and returns
 * a `defaultHeaders` object with `X-Builder-Ref` set. The returned headers
 * are meant to be spread into `PaxClient` construction via `defaultHeaders`
 * OR into a per-request `RequestOptions.headers`.
 *
 * Backend behavior: `POST /v1/orders` reads the `X-Builder-Ref` header and,
 * IF the acting user has no existing acquisition attribution, sets it once
 * (sticky, never overwrites — same semantics as signup `?ref=`). Response
 * echoes `attribution.ref_applied` for confirmation.
 *
 * @example
 *   import { PaxClient, attachRef } from "@predictasiax/api";
 *
 *   const { headers, ref } = attachRef({ storage: "localStorage" });
 *   const pax = new PaxClient({ apiKey: "sk_live_...", defaultHeaders: headers });
 *   // From now on every request carries X-Builder-Ref: <ref>.
 *
 * @example
 *   // Manual override — server-side or when URL parsing not available:
 *   const { headers } = attachRef({ ref: "BLD_kol_alpha" });
 */

export interface AttachRefOptions {
  /** URL query param name to read the ref from. Default: "ref". */
  queryParam?: string;
  /** Explicit ref value (skips URL parsing entirely). */
  ref?: string;
  /** Where to persist the ref for cross-request continuity. */
  storage?: "cookie" | "localStorage" | "memory";
  /** Cookie / localStorage key. Default: "pax_builder_ref". */
  storageKey?: string;
  /** Cookie max-age in seconds. Default 90d. */
  cookieMaxAgeSec?: number;
  /** Cookie domain. Default: current host. */
  cookieDomain?: string;
  /** Optional pre-existing URL to parse instead of `window.location.href`. */
  url?: string;
}

export interface AttachRefResult {
  /** The resolved ref value or null if none found. */
  ref: string | null;
  /**
   * Default headers ready to spread into PaxClient constructor
   * (`defaultHeaders`) or per-request `RequestOptions.headers`.
   * Empty object when ref is null.
   */
  headers: Record<string, string>;
  /** Whether the ref was persisted this call. */
  persisted: boolean;
  /** Source: "explicit" | "url" | "cookie" | "localStorage" | "memory" | "none". */
  source: string;
}

const DEFAULT_STORAGE_KEY = "pax_builder_ref";
const DEFAULT_COOKIE_MAX_AGE = 90 * 24 * 3600;
const HEADER_NAME = "X-Builder-Ref";
let _memoryStore: string | null = null;

function _isBrowser(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

function _sanitize(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim().slice(0, 64);
  // Whitelist safe chars: builder_ref IDs are ASCII alnum + hyphen + underscore.
  if (!/^[A-Za-z0-9_-]{3,64}$/.test(s)) return null;
  return s;
}

function _readCookie(name: string): string | null {
  if (!_isBrowser()) return null;
  const parts = document.cookie.split(";").map((s) => s.trim());
  for (const p of parts) {
    const eq = p.indexOf("=");
    if (eq === -1) continue;
    const k = p.slice(0, eq).trim();
    if (k === name) return decodeURIComponent(p.slice(eq + 1));
  }
  return null;
}

function _writeCookie(name: string, value: string, maxAgeSec: number, domain?: string): void {
  if (!_isBrowser()) return;
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=/`,
    `Max-Age=${maxAgeSec}`,
    `SameSite=Lax`,
  ];
  if (window.location && window.location.protocol === "https:") parts.push("Secure");
  if (domain) parts.push(`Domain=${domain}`);
  document.cookie = parts.join("; ");
}

function _readLocalStorage(key: string): string | null {
  try {
    if (!_isBrowser() || !window.localStorage) return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function _writeLocalStorage(key: string, value: string): void {
  try {
    if (!_isBrowser() || !window.localStorage) return;
    window.localStorage.setItem(key, value);
  } catch {
    /* private-mode / quota */
  }
}

function _parseRefFromUrl(url: string | undefined, param: string): string | null {
  const src = url ?? (_isBrowser() ? window.location.href : "");
  if (!src) return null;
  try {
    const u = new URL(src);
    return _sanitize(u.searchParams.get(param));
  } catch {
    return null;
  }
}

/**
 * Detect + persist a builder ref, then return headers ready for PaxClient.
 *
 * Precedence: explicit `ref` opt → stored ref (cookie → localStorage →
 * in-memory) → URL `?ref=` → none.
 *
 * First write wins: a `?ref=` in the URL is persisted only when no ref is
 * stored yet, so a later link cannot silently replace the referral that
 * brought the user in (same sticky semantics as the server). Only an explicit
 * `ref` option, or `clearRef()` first, replaces a stored value.
 */
export function attachRef(opts: AttachRefOptions = {}): AttachRefResult {
  const param = opts.queryParam ?? "ref";
  const key = opts.storageKey ?? DEFAULT_STORAGE_KEY;
  const storage = opts.storage ?? (_isBrowser() ? "cookie" : "memory");

  // 1. Explicit
  if (opts.ref) {
    const s = _sanitize(opts.ref);
    if (s) {
      _persist(s, key, storage, opts);
      return { ref: s, headers: { [HEADER_NAME]: s }, persisted: true, source: "explicit" };
    }
  }

  // 2. Already stored (first write wins)
  const ck = _sanitize(_readCookie(key));
  if (ck) return { ref: ck, headers: { [HEADER_NAME]: ck }, persisted: false, source: "cookie" };
  const ls = _sanitize(_readLocalStorage(key));
  if (ls) return { ref: ls, headers: { [HEADER_NAME]: ls }, persisted: false, source: "localStorage" };
  const mem = _sanitize(_memoryStore);
  if (mem) return { ref: mem, headers: { [HEADER_NAME]: mem }, persisted: false, source: "memory" };

  // 3. URL — persisted only because nothing was stored
  const urlRef = _parseRefFromUrl(opts.url, param);
  if (urlRef) {
    _persist(urlRef, key, storage, opts);
    return { ref: urlRef, headers: { [HEADER_NAME]: urlRef }, persisted: true, source: "url" };
  }

  return { ref: null, headers: {}, persisted: false, source: "none" };
}

function _persist(value: string, key: string, storage: NonNullable<AttachRefOptions["storage"]>, opts: AttachRefOptions): void {
  switch (storage) {
    case "cookie":
      _writeCookie(key, value, opts.cookieMaxAgeSec ?? DEFAULT_COOKIE_MAX_AGE, opts.cookieDomain);
      break;
    case "localStorage":
      _writeLocalStorage(key, value);
      break;
    case "memory":
      _memoryStore = value;
      break;
  }
}

/**
 * Explicit clear — removes the ref from all storages this SDK owns.
 * Useful on logout or user-initiated attribution reset.
 */
export function clearRef(opts: { storageKey?: string; cookieDomain?: string } = {}): void {
  const key = opts.storageKey ?? DEFAULT_STORAGE_KEY;
  _memoryStore = null;
  if (_isBrowser()) {
    _writeCookie(key, "", 0, opts.cookieDomain);
    try { window.localStorage && window.localStorage.removeItem(key); } catch { /* ignore */ }
  }
}
