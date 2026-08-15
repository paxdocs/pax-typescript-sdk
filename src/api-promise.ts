/**
 * APIPromise<T> — a Promise that also exposes the raw HTTP Response.
 *
 * Every SDK method returns an APIPromise. Awaiting it yields the parsed
 * body (data). Calling `.withResponse()` yields both the parsed data and
 * the raw Response (headers, status, request_id). Calling `.asResponse()`
 * yields just the raw Response without parsing.
 *
 * Pattern mirrors the OpenAI / Anthropic TypeScript SDKs.
 *
 * @example
 *     const account = await pax.account.retrieve();
 *
 *     const { data, response, requestId } = await pax.account.retrieve().withResponse();
 *     console.log(response.headers.get("x-ratelimit-remaining"));
 *
 *     const raw = await pax.account.retrieve().asResponse();
 *     console.log(raw.status);
 */

export interface APIResponseInfo {
  status: number;
  headers: Headers;
  requestId: string | null;
  raw: Response;
}

export interface WithResponseResult<T> {
  data: T;
  response: Response;
  requestId: string | null;
  headers: Headers;
  status: number;
}

/**
 * A thenable that lazily executes the request and lets the caller pick
 * whether they want the parsed data, both data+response, or just the raw
 * response.
 */
export class APIPromise<T> implements PromiseLike<T> {
  private readonly _run: () => Promise<{ data: T; response: Response }>;
  private _executed: Promise<{ data: T; response: Response }> | null = null;

  constructor(run: () => Promise<{ data: T; response: Response }>) {
    this._run = run;
  }

  private _exec(): Promise<{ data: T; response: Response }> {
    if (!this._executed) this._executed = this._run();
    return this._executed;
  }

  then<R1 = T, R2 = never>(
    onFulfilled?: ((value: T) => R1 | PromiseLike<R1>) | null,
    onRejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
  ): Promise<R1 | R2> {
    return this._exec().then((r) => r.data).then(onFulfilled, onRejected);
  }

  catch<R = never>(onRejected?: ((reason: unknown) => R | PromiseLike<R>) | null): Promise<T | R> {
    return this._exec().then((r) => r.data).catch(onRejected);
  }

  finally(onFinally?: (() => void) | null): Promise<T> {
    return this._exec().then((r) => r.data).finally(onFinally);
  }

  /** Return the parsed data plus the raw Response object. */
  async withResponse(): Promise<WithResponseResult<T>> {
    const { data, response } = await this._exec();
    return {
      data,
      response,
      requestId: response.headers.get("x-request-id") ?? response.headers.get("request-id") ?? null,
      headers: response.headers,
      status: response.status,
    };
  }

  /** Return the raw Response object. Body has already been read for parsing. */
  async asResponse(): Promise<Response> {
    const { response } = await this._exec();
    return response;
  }
}

/** Extract the canonical request_id from any Response or PAX meta envelope. */
export function extractRequestId(response: Response, envelopeMeta?: { request_id?: string }): string | null {
  return (
    envelopeMeta?.request_id ??
    response.headers.get("x-request-id") ??
    response.headers.get("request-id") ??
    null
  );
}
