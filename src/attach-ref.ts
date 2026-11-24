/**
 * attach-ref.ts — DEPRECATED since 3.3.0 (2026-11-24)
 *
 * PAX records a user's acquisition builder only when the user creates their predictasiax.com
 * account from a builder link (the widget's trade link, or any predictasiax.com URL carrying
 * `?ref_app=bld_...`; first link within 30 days, set once). The `X-Builder-Ref` order header
 * this helper used to send no longer records anything: an API order is placed by the key
 * holder's own account, so the header could only attribute that account to itself.
 *
 * `attachRef()` still reads and stores a ref so existing code keeps working, but returns
 * empty `headers` and logs one deprecation warning per process. It will be removed in 4.0.
 * To earn acquisition fee share, send visitors to predictasiax.com with `?ref_app=<your
 * builder id>` (see docs.predictasiax.com/builders).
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
   * Always an empty object since 3.3.0 (the `X-Builder-Ref` header no longer records
   * acquisition). Kept so existing `defaultHeaders: headers` code keeps compiling.
   */
  headers: Record<string, string>;
  /** Whether the ref was persisted this call. */
  persisted: boolean;
  /** Source: "explicit" | "url" | "cookie" | "localStorage" | "memory" | "none". */
  source: string;
}

const DEFAULT_STORAGE_KEY = "pax_builder_ref";
const DEFAULT_COOKIE_MAX_AGE = 90 * 24 * 3600;
let _memoryStore: string | null = null;
let _warned = false;

function _warnDeprecated(): void {
  if (_warned) return;
  _warned = true;
  try {
    // eslint-disable-next-line no-console
    console.warn(
      "[@predictasiax/api] attachRef() is deprecated: the X-Builder-Ref header no longer records " +
      "acquisition, so no header is sent. Acquisition is set when a user signs up on predictasiax.com " +
      "from a ?ref_app=<builder id> link. attachRef() will be removed in 4.0.",
    );
  } catch { /* no console */ }
}

function _result(ref: string | null, persisted: boolean, source: string): AttachRefResult {
  if (ref) _warnDeprecated();
  return { ref, headers: {}, persisted, source };
}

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
 * @deprecated since 3.3.0 — the `X-Builder-Ref` header no longer records acquisition and is
 * no longer sent (`headers` is always empty). Acquisition is set when a user signs up on
 * predictasiax.com from a `?ref_app=<builder id>` link. Removed in 4.0.
 *
 * Detect + persist a builder ref.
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
      return _result(s, true, "explicit");
    }
  }

  // 2. Already stored (first write wins)
  const ck = _sanitize(_readCookie(key));
  if (ck) return _result(ck, false, "cookie");
  const ls = _sanitize(_readLocalStorage(key));
  if (ls) return _result(ls, false, "localStorage");
  const mem = _sanitize(_memoryStore);
  if (mem) return _result(mem, false, "memory");

  // 3. URL — persisted only because nothing was stored
  const urlRef = _parseRefFromUrl(opts.url, param);
  if (urlRef) {
    _persist(urlRef, key, storage, opts);
    return _result(urlRef, true, "url");
  }

  return _result(null, false, "none");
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
 * @deprecated since 3.3.0, with `attachRef()`. Removed in 4.0.
 *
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
