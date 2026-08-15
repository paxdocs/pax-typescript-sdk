/**
 * Shared helpers for resource classes.
 *
 * Every resource holds a reference to the HttpClient. The APIPromise +
 * CursorPage plumbing lives here so individual resources stay short and
 * declarative.
 */

import { APIPromise } from "../api-promise.js";
import { CursorPage, PagePromise, type CursorPageInit, type CursorPageParams } from "../pagination.js";
import type { HttpClient, QueryParams, RawResponse } from "../http.js";
import type { RequestOptions } from "../request-options.js";
import type { Envelope, ListEnvelope } from "../types.js";

export abstract class Resource {
  constructor(protected readonly _http: HttpClient) {}

  /** Wrap an unwrapped-data GET/POST/DELETE in APIPromise<T>. */
  protected _apiPromise<T>(
    run: () => Promise<RawResponse<Envelope<T>>>,
  ): APIPromise<T> {
    return new APIPromise<T>(async () => {
      const raw = await run();
      const data = (raw.body?.data ?? raw.body) as T;
      return { data, response: raw.response };
    });
  }

  /**
   * Wrap a paginated GET in APIPromise<CursorPage<T>>.
   *
   * `fetchNext` is a callback the returned CursorPage uses to walk the
   * next page — it must resend the same request with the new cursor and
   * return an APIPromise<CursorPage<T>> so it composes.
   */
  protected _pagePromise<T>(
    run: () => Promise<RawResponse<ListEnvelope<T>>>,
    fetchNext: CursorPageInit<T>["fetchNext"],
    requestOptions?: RequestOptions,
  ): PagePromise<T> {
    return new PagePromise<T>(async () => {
      const raw = await run();
      const body = raw.body;
      const items = Array.isArray(body?.data) ? body.data : [];
      const nextCursor = body?.next_cursor ?? null;
      const hasMore = body?.has_more ?? (nextCursor !== null && nextCursor !== "");
      const page = new CursorPage<T>({
        data: items,
        nextCursor,
        hasMore,
        response: raw.response,
        fetchNext,
        requestOptions,
      });
      return { data: page, response: raw.response };
    });
  }
}

/**
 * Coerce user-friendly camelCase pagination params into snake_case wire form.
 * `limit` is passed through untouched; `cursor` alias `after` also accepted.
 */
export function paginationParams(p: CursorPageParams | undefined): QueryParams {
  if (!p) return {};
  const out: QueryParams = {};
  if (p.limit !== undefined) out.limit = p.limit as number;
  if (typeof p.cursor === "string") out.cursor = p.cursor;
  return out;
}
