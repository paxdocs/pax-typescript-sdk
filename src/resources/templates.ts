/**
 * Templates resource — parameterized market blueprints.
 *
 *   GET  /v1/markets/templates    list()
 *
 * Templates aren't paginated (small enum-like set), so this returns
 * MarketTemplate[] directly.
 */

import type { APIPromise } from "../api-promise.js";
import type { RequestOptions } from "../request-options.js";
import type { Category, Envelope, MarketTemplate, MarketType } from "../types.js";
import { Resource } from "./base.js";
import type { QueryParams } from "../http.js";

export interface ListTemplatesParams {
  category?: Category;
  marketType?: MarketType;
}

export class TemplatesResource extends Resource {
  list(params: ListTemplatesParams = {}, opts?: RequestOptions): APIPromise<MarketTemplate[]> {
    const query: QueryParams = {};
    if (params.category) query.category = params.category;
    if (params.marketType) query.market_type = params.marketType;
    return this._apiPromise<MarketTemplate[]>(() =>
      this._http.request<Envelope<MarketTemplate[]>>(
        "GET",
        "/v1/markets/templates",
        Object.keys(query).length ? query : undefined,
        undefined,
        opts,
      ),
    );
  }
}
