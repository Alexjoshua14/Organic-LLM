import type { SpendScope } from "./state";

/** Machine-readable code on a spend-guard refusal, for client copy and the usage-limit panel. */
export const SPEND_LIMIT_ERROR_CODE = "spend_limit";
export const SPEND_UNAVAILABLE_ERROR_CODE = "spend_unavailable";

export type SpendLimitBody = {
  error: string;
  status: 429 | 503;
  code: typeof SPEND_LIMIT_ERROR_CODE | typeof SPEND_UNAVAILABLE_ERROR_CODE;
  scope?: SpendScope;
  /** ISO time the account can spend again; absent when a single call is larger than the limit. */
  resumeAt?: string;
};

const COPY: Record<SpendScope, string> = {
  bucket: "Usage limit reached",
  rolling: "Five-hour usage limit reached",
  pace: "Too much work started at once",
  too_large: "This request is larger than the usage limit allows",
  busy: "Too many calls are running at once",
};

export function spendLimitBody(scope: SpendScope, resumeAt: number | null): SpendLimitBody {
  return {
    error: COPY[scope],
    status: 429,
    code: SPEND_LIMIT_ERROR_CODE,
    scope,
    ...(resumeAt !== null ? { resumeAt: new Date(resumeAt).toISOString() } : {}),
  };
}

/**
 * A model call the spend guard refused before it was sent. Like a plan-budget stop this is
 * policy, not a fault: streams end at once, keep what was generated, and the client shows the
 * usage-limit panel. The message is the JSON body the client parses.
 */
export class SpendLimitStopError extends Error {
  readonly body: SpendLimitBody;

  constructor(body: SpendLimitBody) {
    super(JSON.stringify(body));
    this.name = "SpendLimitStopError";
    this.body = body;
  }
}

export function isSpendLimitStopError(error: unknown): error is SpendLimitStopError {
  return error instanceof SpendLimitStopError;
}

/** The guard's store could not be read or written; calls fail closed until it recovers. */
export function spendUnavailableError(): SpendLimitStopError {
  return new SpendLimitStopError({
    error: "Usage limits can't be checked right now",
    status: 503,
    code: SPEND_UNAVAILABLE_ERROR_CODE,
  });
}

/** A JSON 429/503 response for routes that refuse before streaming. */
export function spendLimitResponse(body: SpendLimitBody, now = Date.now()): Response {
  const resumeAt = body.resumeAt ? Date.parse(body.resumeAt) : Number.NaN;
  const retryAfter = Number.isFinite(resumeAt)
    ? Math.max(1, Math.ceil((resumeAt - now) / 1000))
    : body.status === 503
      ? 30
      : undefined;

  // Only this HTTP route gate runs before the turn is accepted. A later provider
  // refusal carries no permission to replay tools, even before the first text delta.
  return Response.json(
    { ...body, safeToResume: true },
    {
      status: body.status,
      headers: {
        "Cache-Control": "no-store",
        ...(retryAfter !== undefined ? { "Retry-After": String(retryAfter) } : {}),
      },
    }
  );
}
