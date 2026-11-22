/**
 * Sandbox resource — self-serve key mint + Builder track applications.
 *
 * Sandbox is a *tier* on the production API (tier=self_serve), not a separate
 * host. Mint an anonymous sk_live_ key with $10/order + $100/day notional caps,
 * or apply for a Builder track (self_serve / rfb-* / genesis / etc.) to get an
 * auto-provisioned key for auto-approve tracks or queued human review for
 * genesis / institutional.
 *
 *   POST /v1/sandbox-keys        keys.mint()
 *   POST /v1/apply               apply.create()
 *   GET  /v1/apply/{code}        apply.retrieve()
 */

import type { APIPromise } from "../api-promise.js";
import type { RequestOptions } from "../request-options.js";
import type {
  ApplicationResult,
  ApplicationStatus,
  Envelope,
  SandboxKeyResult,
} from "../types.js";
import { Resource } from "./base.js";

export interface SandboxKeyMintParams {
  orgName: string;
  contactHandle?: string;
}

export interface ApplyCreateParams {
  /**
   * Track ID — one of: `genesis`, `self_serve`, `rfb-japan-app`, `rfb-ai-agent`,
   * `rfb-telegram-bot`, `rfb-news-media`, `rfb-sports`, `rfb-election`,
   * `rfb-terminal`, `rfb-mm-stack`, `data`, `app`, `agent`, `distribution`,
   * `market`, `liquidity`, `oracle`, `reviewer`, `operator`, `institutional`.
   *
   * Self-serve + RFB tracks auto-provision an sk_live_ key on submit (returned
   * in `api_key` on the response). `genesis` and `institutional` queue for
   * human review (~5 business days).
   */
  track: string;
  email?: string;
  org?: string;
  url?: string;
  description?: string;
}

/**
 * SandboxKeysResource — POST /v1/sandbox-keys.
 * Anonymous, per-IP-quota, returns a tier=self_serve sk_live_ key shown ONCE.
 */
export class SandboxKeysResource extends Resource {
  mint(params: SandboxKeyMintParams, opts?: RequestOptions): APIPromise<SandboxKeyResult> {
    const body: Record<string, unknown> = { org_name: params.orgName };
    if (params.contactHandle !== undefined) body.contact_handle = params.contactHandle;
    return this._apiPromise<SandboxKeyResult>(() =>
      this._http.request<Envelope<SandboxKeyResult>>(
        "POST",
        "/v1/sandbox-keys",
        undefined,
        body,
        opts,
      ),
    );
  }
}

/**
 * ApplyResource — POST /v1/apply and GET /v1/apply/{code}.
 * Apply for a Builder track; auto-approve tracks return an sk_live_ key
 * immediately (shown ONCE), review tracks return an application_code.
 */
export class ApplyResource extends Resource {
  create(params: ApplyCreateParams, opts?: RequestOptions): APIPromise<ApplicationResult> {
    return this._apiPromise<ApplicationResult>(() =>
      this._http.request<Envelope<ApplicationResult>>(
        "POST",
        "/v1/apply",
        undefined,
        params,
        opts,
      ),
    );
  }

  retrieve(applicationCode: string, opts?: RequestOptions): APIPromise<ApplicationStatus> {
    return this._apiPromise<ApplicationStatus>(() =>
      this._http.request<Envelope<ApplicationStatus>>(
        "GET",
        `/v1/apply/${encodeURIComponent(applicationCode)}`,
        undefined,
        undefined,
        opts,
      ),
    );
  }
}

/**
 * Legacy top-level namespace kept for backward compatibility of imports.
 * The v2 flow uses `pax.sandboxKeys.mint()` and `pax.apply.create()` directly.
 * Old v1 methods (faucet / reset / mockOracle) were removed when sandbox
 * became a tier on production rather than a separate host.
 */
export class SandboxResource extends Resource {}
