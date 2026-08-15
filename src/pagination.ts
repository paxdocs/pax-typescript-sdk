/**
 * Cursor-based pagination with async iteration.
 *
 * PAX list endpoints return `{ data: T[], next_cursor: string | null, has_more: bool }`.
 * `CursorPage<T>` wraps that and lets callers pick their style:
 *
 *   // 1) Auto-iterate across all pages (network I/O per page)
 *   for await (const market of pax.markets.list({ limit: 100 })) {
 *     console.log(market.id);
 *   }
 *
 *   // 2) Single page, manual paging
 *   let page = await pax.markets.list({ limit: 100 });
 *   for (const market of page.data) { ... }
 *   while (page.hasNextPage()) page = await page.getNextPage();
 *
 *   // 3) Collect all into an array (bounded, guards runaway loops)
 *   const all = await pax.markets.list().collect({ limit: 5000 });
 *
 * The pattern mirrors OpenAI / Stripe SDKs.
 */

import { APIPromise } from "./api-promise.js";
import type { RequestOptions } from "./request-options.js";

export interface CursorPageParams {
  limit?: number;
  cursor?: string;
  [k: string]: unknown;
}

export interface CursorPageInit<T> {
  data: T[];
  nextCursor: string | null;
  hasMore: boolean;
  response: Response;
  /** How to fetch the next page — used by `getNextPage` / async iteration. */
  fetchNext: (cursor: string, opts?: RequestOptions) => APIPromise<CursorPage<T>>;
  /** Options carried through to the next-page request (signal + timeout etc.) */
  requestOptions?: RequestOptions;
}

export class CursorPage<T> implements AsyncIterable<T> {
  readonly data: T[];
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
  readonly response: Response;
  private readonly _fetchNext: CursorPageInit<T>["fetchNext"];
  private readonly _requestOptions?: RequestOptions;

  constructor(init: CursorPageInit<T>) {
    this.data = init.data;
    this.nextCursor = init.nextCursor;
    this.hasMore = init.hasMore;
    this.response = init.response;
    this._fetchNext = init.fetchNext;
    this._requestOptions = init.requestOptions;
  }

  hasNextPage(): boolean {
    return this.hasMore && this.nextCursor !== null && this.nextCursor !== "";
  }

  getNextPage(): APIPromise<CursorPage<T>> {
    if (!this.hasNextPage()) {
      throw new Error("No next page — call hasNextPage() first");
    }
    return this._fetchNext(this.nextCursor as string, this._requestOptions);
  }

  /**
   * Async iterate every item across every page. Fetches subsequent pages
   * lazily as the caller consumes.
   */
  async *[Symbol.asyncIterator](): AsyncIterator<T> {
    let page: CursorPage<T> = this;
    while (true) {
      for (const item of page.data) yield item;
      if (!page.hasNextPage()) break;
      page = await page.getNextPage();
    }
  }

  /**
   * Collect every item across every page into a single array. Guarded by
   * `limit` to prevent unbounded memory growth.
   */
  async collect(opts: { limit?: number } = {}): Promise<T[]> {
    const cap = opts.limit ?? 10_000;
    const out: T[] = [];
    for await (const item of this) {
      out.push(item);
      if (out.length >= cap) break;
    }
    return out;
  }
}

/**
 * A Promise resolving to a CursorPage<T> that is also directly async-iterable —
 * callers can either `await` it to get the first page, or `for await` it to
 * walk every item across every page. Mirrors the OpenAI SDK pattern.
 *
 * @example
 *     for await (const market of pax.markets.list()) { ... }
 *     const page = await pax.markets.list();
 */
export class PagePromise<T> extends APIPromise<CursorPage<T>> implements AsyncIterable<T> {
  async *[Symbol.asyncIterator](): AsyncIterator<T> {
    const page = await this;
    for await (const item of page) yield item;
  }
}
