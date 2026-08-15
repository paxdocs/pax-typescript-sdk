/**
 * Exception hierarchy for the PAX SDK.
 *
 * Every PAX error response returns a canonical envelope with an `error.code`.
 * The client maps HTTP status + error.code to the most specific error class.
 * Catch `PaxError` for a blanket catch, or specific subclasses for granular
 * handling.
 */

export interface PaxErrorDetails {
  [key: string]: unknown;
}

export interface PaxErrorPayload {
  ok: false;
  error: string | { code: string; message: string; details?: PaxErrorDetails };
  message?: string;
  meta?: { request_id?: string; [k: string]: unknown };
}

export class PaxError extends Error {
  readonly code: string;
  readonly httpStatus: number;
  readonly requestId: string | null;
  readonly details: PaxErrorDetails;
  readonly responseJson: PaxErrorPayload | null;

  constructor(opts: {
    code: string;
    message: string;
    httpStatus: number;
    requestId?: string | null;
    details?: PaxErrorDetails;
    responseJson?: PaxErrorPayload | null;
  }) {
    const suffix = opts.requestId ? ` (request_id=${opts.requestId})` : "";
    super(`[${opts.code}] ${opts.message}${suffix}`);
    this.name = "PaxError";
    this.code = opts.code;
    this.httpStatus = opts.httpStatus;
    this.requestId = opts.requestId ?? null;
    this.details = opts.details ?? {};
    this.responseJson = opts.responseJson ?? null;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

// ── 4xx family ──────────────────────────────────────────────────────────────
export class PaxAuthError extends PaxError {
  constructor(o: ConstructorParameters<typeof PaxError>[0]) {
    super(o);
    this.name = "PaxAuthError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class PaxWrongEnvKeyError extends PaxAuthError {
  constructor(o: ConstructorParameters<typeof PaxError>[0]) {
    super(o);
    this.name = "PaxWrongEnvKeyError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class PaxValidationError extends PaxError {
  constructor(o: ConstructorParameters<typeof PaxError>[0]) {
    super(o);
    this.name = "PaxValidationError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class PaxNotFoundError extends PaxError {
  constructor(o: ConstructorParameters<typeof PaxError>[0]) {
    super(o);
    this.name = "PaxNotFoundError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class PaxSandboxOnlyError extends PaxNotFoundError {
  constructor(o: ConstructorParameters<typeof PaxError>[0]) {
    super(o);
    this.name = "PaxSandboxOnlyError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class PaxConflictError extends PaxError {
  constructor(o: ConstructorParameters<typeof PaxError>[0]) {
    super(o);
    this.name = "PaxConflictError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class PaxRateLimitError extends PaxError {
  readonly retryAfter: number | null;
  constructor(o: ConstructorParameters<typeof PaxError>[0] & { retryAfter?: number | null }) {
    super(o);
    this.name = "PaxRateLimitError";
    this.retryAfter = o.retryAfter ?? null;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

// ── 5xx family ──────────────────────────────────────────────────────────────
export class PaxServerError extends PaxError {
  constructor(o: ConstructorParameters<typeof PaxError>[0]) {
    super(o);
    this.name = "PaxServerError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class PaxReadOnlyModeError extends PaxError {
  constructor(o: ConstructorParameters<typeof PaxError>[0]) {
    super(o);
    this.name = "PaxReadOnlyModeError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class PaxCircuitBreakerError extends PaxError {
  constructor(o: ConstructorParameters<typeof PaxError>[0]) {
    super(o);
    this.name = "PaxCircuitBreakerError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

// ── Mapping helper ──────────────────────────────────────────────────────────
const CODE_MAP: Record<string, typeof PaxError> = {
  WRONG_ENV_KEY: PaxWrongEnvKeyError,
  SANDBOX_ONLY: PaxSandboxOnlyError,
  READ_ONLY_MODE: PaxReadOnlyModeError,
  CIRCUIT_BREAKER_OPEN: PaxCircuitBreakerError,
};

const STATUS_MAP: Record<number, typeof PaxError> = {
  400: PaxValidationError,
  401: PaxAuthError,
  403: PaxAuthError,
  404: PaxNotFoundError,
  409: PaxConflictError,
  429: PaxRateLimitError,
  500: PaxServerError,
  502: PaxServerError,
  503: PaxServerError,
  504: PaxServerError,
};

export function buildError(
  httpStatus: number,
  payload: PaxErrorPayload,
  retryAfter: number | null = null,
): PaxError {
  let code = "UNKNOWN";
  let message = "Unknown error";
  let details: PaxErrorDetails = {};

  const rawErr = payload?.error;
  if (rawErr && typeof rawErr === "object") {
    code = String(rawErr.code ?? "UNKNOWN");
    message = String(rawErr.message ?? code);
    details = rawErr.details ?? {};
  } else if (typeof rawErr === "string") {
    code = rawErr;
    message = String(payload.message ?? code);
  }

  const requestId = (payload.meta && typeof payload.meta === "object")
    ? (payload.meta.request_id as string | undefined) ?? null
    : null;

  const ExcClass = CODE_MAP[code] ?? STATUS_MAP[httpStatus] ?? PaxError;

  if (ExcClass === PaxRateLimitError) {
    return new PaxRateLimitError({
      code, message, httpStatus, requestId, details, responseJson: payload, retryAfter,
    });
  }
  return new (ExcClass as new (o: ConstructorParameters<typeof PaxError>[0]) => PaxError)({
    code, message, httpStatus, requestId, details, responseJson: payload,
  });
}
