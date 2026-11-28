/**
 * PaxWSClient — real-time market data + private events over WebSocket.
 *
 * Features
 *   - Isomorphic: uses native `WebSocket` in browsers / Deno / Bun / Edge,
 *     and the `ws` package in Node.js. Runtime auto-detected.
 *   - Auto-reconnect with exponential backoff (full jitter).
 *   - Subscription memory: dynamic subscribe/unsubscribe are tracked
 *     locally and resent on every reconnect. Callers never have to
 *     re-subscribe manually after a network blip.
 *   - Per-event handlers (`.on("fast_tick", cb)`), catch-all (`.onAny`),
 *     and typed error events (`.on("error", cb)`).
 *   - `.connect()` returns a Promise that resolves on OPEN and rejects
 *     on the first connect failure (before entering the reconnect loop).
 *
 * Private events (e.g. `user_orders_update`) need a sign-in token. API keys are
 * never sent on the socket: the client mints a single-use token over REST
 * (`POST /v1/ws/token`) before every connect and reconnect.
 *
 * @example
 *     const ws = new PaxWSClient({ apiKey: "sk_live_...",
 *       subscribeOnConnect: ["fast_tick"] });
 *     // HMAC keys / OAuth: tokenProvider: async () => (await client.account.wsToken()).token
 *     ws.on("fast_tick", (e) => console.log(e));
 *     await ws.connect();
 *     ws.subscribe(["trade_executed"]);
 *     // ... later
 *     ws.close();
 */

import type { Env } from "./types.js";

// Same WSS endpoint for all envs — sandbox is a tier on the key, not a host.
const ENV_URLS: Record<string, string> = {
  production: "wss://predictasiax.com/ws",
  prod:       "wss://predictasiax.com/ws",
  live:       "wss://predictasiax.com/ws",
  sandbox:    "wss://predictasiax.com/ws",
  test:       "wss://predictasiax.com/ws",
};

export interface WsEvent {
  type?: string;
  [k: string]: unknown;
}

export type WsHandler = (evt: WsEvent) => void;
export type WsErrorHandler = (err: Error) => void;

export interface PaxWSClientOptions {
  /** Bearer API key. Used only over HTTPS to mint a sign-in token per connect. */
  apiKey?: string;
  /** Web session token from predictasiax.com, sent as-is in AUTH. */
  bearerToken?: string;
  /**
   * Returns a fresh single-use sign-in token (`POST /v1/ws/token`). Called on every
   * connect and reconnect. Takes precedence over `apiKey` and `bearerToken`.
   */
  tokenProvider?: () => Promise<string>;
  /** REST base used to mint tokens from `apiKey`. Default https://api.predictasiax.com */
  apiBaseUrl?: string;
  env?: Env;
  url?: string;
  locale?: string;
  reconnect?: boolean;
  backoffMinSec?: number;
  backoffMaxSec?: number;
  subscribeOnConnect?: string[];
  pingIntervalMs?: number;
  /** Injectable WebSocket constructor — for testing or custom runtimes. */
  WebSocketImpl?: typeof globalThis.WebSocket;
}

type WsState = "idle" | "connecting" | "open" | "closing" | "closed";

/**
 * Minimal WebSocket surface used by the client. Both browser
 * `WebSocket` and `ws.WebSocket` conform to this interface (post-adapter).
 */
interface UniversalWS {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  readonly readyState: number;
  onopen: ((this: unknown, ev: unknown) => unknown) | null;
  onmessage: ((this: unknown, ev: { data: unknown }) => unknown) | null;
  onerror: ((this: unknown, ev: unknown) => unknown) | null;
  onclose: ((this: unknown, ev: unknown) => unknown) | null;
}

const WS_OPEN = 1;

async function resolveWebSocketCtor(
  override?: typeof globalThis.WebSocket,
): Promise<new (url: string) => UniversalWS> {
  if (override) return override as unknown as new (url: string) => UniversalWS;
  if (typeof globalThis.WebSocket !== "undefined") {
    return globalThis.WebSocket as unknown as new (url: string) => UniversalWS;
  }
  // Node.js path: dynamic import so browser bundlers can drop `ws`.
  const wsModule = await import("ws");
  return wsModule.WebSocket as unknown as new (url: string) => UniversalWS;
}


/**
 * The AUTH frame carries the credential, so only `wss://` is accepted.
 * `ws://` is allowed for a loopback host (local development) only.
 */
export function requireSecureWsUrl(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`Invalid WebSocket url: ${url}`);
  }
  if (u.username || u.password) throw new Error("WebSocket url must not contain credentials");
  if (u.protocol === "wss:") return url;
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const loopback = host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost");
  if (u.protocol === "ws:" && loopback) return url;
  throw new Error(`WebSocket url must use wss:// (ws:// is accepted only for localhost); got ${u.protocol}//${u.hostname}`);
}

/**
 * The token-mint call sends the full API key as a bearer, so its base URL gets the same rule
 * as every REST call: https:// only (http:// for a loopback host in local development).
 */
export function requireSecureApiBase(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`Invalid apiBaseUrl: ${url}`);
  }
  if (u.username || u.password) throw new Error("apiBaseUrl must not contain credentials");
  if (u.search || u.hash || /[?#]/.test(url)) throw new Error("apiBaseUrl must not contain a query or fragment");
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const loopback = host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost");
  if (u.protocol === "https:" || (u.protocol === "http:" && loopback)) return url.replace(/\/+$/, "");
  throw new Error(`apiBaseUrl must use https:// (http:// is accepted only for localhost); got ${u.protocol}//${u.hostname}`);
}

/** Server frames that mean the session is not (or no longer) signed in. */
const AUTH_FAILURE_TYPES = new Set(["auth_denied", "force_logout"]);

export class PaxWSClient {
  readonly url: string;
  private readonly apiKey?: string;
  private readonly bearerToken?: string;
  private readonly tokenProvider?: () => Promise<string>;
  private readonly apiBaseUrl: string;
  private locale?: string;
  private readonly reconnect: boolean;
  private readonly backoffMinSec: number;
  private readonly backoffMaxSec: number;
  private readonly pingIntervalMs: number;
  private readonly wsImplOverride?: typeof globalThis.WebSocket;

  private readonly handlers = new Map<string, WsHandler[]>();
  private readonly catchAll: WsHandler[] = [];
  private readonly errorHandlers: WsErrorHandler[] = [];

  /** Every subscribe/unsubscribe is remembered — resent on reconnect. */
  private readonly subscriptions = new Set<string>();

  private ws: UniversalWS | null = null;
  private state: WsState = "idle";
  private backoffCurrent: number;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private stopRequested = false;

  constructor(opts: PaxWSClientOptions = {}) {
    this.apiKey = opts.apiKey;
    this.bearerToken = opts.bearerToken;
    this.apiBaseUrl = requireSecureApiBase(opts.apiBaseUrl ?? "https://api.predictasiax.com");
    this.tokenProvider = opts.tokenProvider ?? (opts.apiKey ? () => this._mintWithApiKey() : undefined);
    this.locale = opts.locale;
    const env = (opts.env ?? "production").toLowerCase();
    this.url = requireSecureWsUrl(opts.url ?? ENV_URLS[env] ?? ENV_URLS.production);
    this.reconnect = opts.reconnect ?? true;
    this.backoffMinSec = opts.backoffMinSec ?? 1;
    this.backoffMaxSec = opts.backoffMaxSec ?? 60;
    this.pingIntervalMs = opts.pingIntervalMs ?? 25_000;
    this.wsImplOverride = opts.WebSocketImpl;
    this.backoffCurrent = this.backoffMinSec;
    if (opts.subscribeOnConnect) {
      for (const ch of opts.subscribeOnConnect) this.subscriptions.add(ch);
    }
  }

  // ── Event registration ───────────────────────────────────────────────────
  on(eventType: string, handler: WsHandler): this {
    if (!this.handlers.has(eventType)) this.handlers.set(eventType, []);
    this.handlers.get(eventType)!.push(handler);
    return this;
  }

  off(eventType: string, handler: WsHandler): this {
    const list = this.handlers.get(eventType);
    if (!list) return this;
    const idx = list.indexOf(handler);
    if (idx >= 0) list.splice(idx, 1);
    return this;
  }

  onAny(handler: WsHandler): this {
    this.catchAll.push(handler);
    return this;
  }

  onError(handler: WsErrorHandler): this {
    this.errorHandlers.push(handler);
    return this;
  }

  // ── Public commands ──────────────────────────────────────────────────────
  subscribe(channels: string[]): void {
    for (const ch of channels) this.subscriptions.add(ch);
    if (this.isOpen()) this._send({ method: "SUBSCRIBE", params: channels });
  }

  unsubscribe(channels: string[]): void {
    for (const ch of channels) this.subscriptions.delete(ch);
    if (this.isOpen()) this._send({ method: "UNSUBSCRIBE", params: channels });
  }

  /** Send AUTH now: with `token`, else a fresh one from tokenProvider / apiKey, else bearerToken. */
  async auth(token?: string): Promise<void> {
    const tok = token ?? (await this._signInToken());
    if (!tok) throw new Error("No auth token — pass token, tokenProvider, apiKey, or bearerToken");
    this._send({ method: "AUTH", token: tok });
  }

  setLocale(locale: string): void {
    this.locale = locale;
    if (this.isOpen()) this._send({ method: "LOCALE", locale });
  }

  isOpen(): boolean {
    return this.state === "open" && this.ws !== null && this.ws.readyState === WS_OPEN;
  }

  /**
   * Connect once and resolve on OPEN. If `reconnect` is true, subsequent
   * disconnects will silently trigger reconnect attempts in the background.
   * If the initial connect fails and `reconnect` is true, the client keeps
   * trying — the returned promise still resolves as soon as the first OPEN
   * happens.
   */
  connect(): Promise<void> {
    this.stopRequested = false;
    if (this.state === "open") return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      let resolved = false;
      const tryConnect = async (): Promise<void> => {
        try {
          await this._connectOnce(() => {
            if (!resolved) { resolved = true; resolve(); }
          });
        } catch (err) {
          if (!this.reconnect || this.stopRequested) {
            if (!resolved) { resolved = true; reject(err); }
            return;
          }
        }
        if (this.stopRequested || !this.reconnect) return;
        // Schedule reconnect with full-jitter backoff.
        const wait = Math.random() * this.backoffCurrent;
        this.backoffCurrent = Math.min(this.backoffMaxSec, this.backoffCurrent * 2);
        setTimeout(() => { void tryConnect(); }, wait * 1000);
      };
      void tryConnect();
    });
  }

  /**
   * Legacy: connect + block forever, re-connecting on close until close().
   * Equivalent to `await client.connect(); await new Promise(r => client.on("close", r))`.
   * Kept for parity with Python SDK's `run()`.
   */
  async run(): Promise<void> {
    await this.connect();
    return new Promise<void>((resolve) => {
      const check = (): void => {
        if (this.stopRequested) resolve();
        else setTimeout(check, 500);
      };
      check();
    });
  }

  /** Stop reconnect loop + close current socket. */
  close(): void {
    this.stopRequested = true;
    this.state = "closing";
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
    if (this.ws) {
      try { this.ws.close(); } catch { /* ignore */ }
    }
  }

  // ── Internals ────────────────────────────────────────────────────────────
  private async _signInToken(): Promise<string | undefined> {
    if (this.tokenProvider) return this.tokenProvider();
    return this.bearerToken;
  }

  private async _mintWithApiKey(): Promise<string> {
    const res = await fetch(`${this.apiBaseUrl}/v1/ws/token`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
      body: "{}",
      redirect: "manual",
      cache: "no-store",
    });
    const body = (await res.json().catch(() => ({}))) as { data?: { token?: string }; error?: { code?: string } };
    const tok = body?.data?.token;
    if (!res.ok || !tok) throw new Error(`ws token mint failed: HTTP ${res.status} ${body?.error?.code ?? ""}`.trim());
    return tok;
  }

  private _send(obj: unknown): void {
    if (!this.ws || this.ws.readyState !== WS_OPEN) {
      throw new Error("WS not open — call connect() first, or subscribe() which queues.");
    }
    this.ws.send(JSON.stringify(obj));
  }

  private async _connectOnce(onOpen: () => void): Promise<void> {
    this.state = "connecting";
    const WSCtor = await resolveWebSocketCtor(this.wsImplOverride);
    const ws = new WSCtor(this.url);
    this.ws = ws;

    return new Promise<void>((resolve, reject) => {
      let openedOnce = false;

      ws.onopen = async (): Promise<void> => {
        this.state = "open";
        openedOnce = true;
        this.backoffCurrent = this.backoffMinSec;

        // Rehydrate: AUTH → LOCALE → SUBSCRIBE (order matters — auth first so
        // the server accepts private channels). Sign-in tokens are single-use, so
        // a fresh one is fetched for every connect.
        let authTok: string | undefined;
        try {
          authTok = await this._signInToken();
        } catch (e) {
          const err = e instanceof Error ? e : new Error(String(e));
          for (const h of this.errorHandlers) {
            try { h(err); } catch { /* swallow */ }
          }
        }
        if (ws.readyState !== WS_OPEN) return;
        if (authTok) ws.send(JSON.stringify({ method: "AUTH", token: authTok }));
        if (this.locale) ws.send(JSON.stringify({ method: "LOCALE", locale: this.locale }));
        if (this.subscriptions.size > 0) {
          ws.send(JSON.stringify({ method: "SUBSCRIBE", params: [...this.subscriptions] }));
        }

        // Heartbeat: the server answers {"type":"ping"} with {"type":"pong"}.
        this.pingTimer = setInterval(() => {
          if (ws.readyState === WS_OPEN) {
            try { ws.send(JSON.stringify({ type: "ping" })); } catch { /* ignore */ }
          }
        }, this.pingIntervalMs);

        onOpen();
      };

      ws.onmessage = (ev): void => {
        const rawStr = typeof ev.data === "string"
          ? ev.data
          : (ev.data instanceof ArrayBuffer)
            ? new TextDecoder().decode(ev.data)
            : (ev.data as { toString(): string }).toString();
        let evt: WsEvent;
        try {
          evt = JSON.parse(rawStr);
        } catch {
          return;
        }
        for (const cb of this.catchAll) {
          try { cb(evt); } catch { /* swallow */ }
        }
        // A refused or revoked sign-in used to be just another frame: private channels went
        // silently quiet while the client looked healthy. Surface it on onError as well.
        if (typeof evt.type === "string" && AUTH_FAILURE_TYPES.has(evt.type)) {
          const code = typeof (evt as any).code === "string" ? (evt as any).code : evt.type;
          const err = Object.assign(new Error(`WebSocket sign-in ${evt.type === "force_logout" ? "revoked" : "refused"}: ${code}`), {
            code: evt.type === "force_logout" ? "WS_FORCE_LOGOUT" : "WS_AUTH_DENIED",
            event: evt,
          });
          for (const h of this.errorHandlers) {
            try { h(err); } catch { /* swallow */ }
          }
        }
        if (typeof evt.type === "string") {
          const list = this.handlers.get(evt.type);
          if (list) for (const cb of list) {
            try { cb(evt); } catch { /* swallow */ }
          }
        }
      };

      ws.onerror = (): void => {
        const err = new Error("WebSocket connection error");
        for (const h of this.errorHandlers) {
          try { h(err); } catch { /* swallow */ }
        }
        if (!openedOnce) reject(err);
      };

      ws.onclose = (): void => {
        this.state = "closed";
        if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
        // If we never opened, propagate as connect failure. Otherwise resolve
        // so the outer loop can decide whether to reconnect.
        if (openedOnce) resolve();
        else reject(new Error("WebSocket closed before OPEN"));
      };
    });
  }
}
