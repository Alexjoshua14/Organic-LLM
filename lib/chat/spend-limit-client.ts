/**
 * Client-safe spend-limit error parsing and resume copy.
 *
 * Do not import `@/lib/spend-guard` here: that barrel is `server-only`. Keep the wire codes
 * aligned with `lib/spend-guard/errors.ts` (read-only for the client).
 */

export const SPEND_LIMIT_ERROR_CODE = "spend_limit" as const;
export const SPEND_UNAVAILABLE_ERROR_CODE = "spend_unavailable" as const;

export const SPEND_LIMIT_SCOPES = ["bucket", "rolling", "pace", "too_large", "busy"] as const;

export type SpendLimitScope = (typeof SPEND_LIMIT_SCOPES)[number];
export type SpendLimitErrorCode =
  | typeof SPEND_LIMIT_ERROR_CODE
  | typeof SPEND_UNAVAILABLE_ERROR_CODE;

export type SpendLimitNotice = {
  code: SpendLimitErrorCode;
  title: string;
  safeToResume?: boolean;
  resumeAtMs: number | null;
  scope?: SpendLimitScope;
};

const SCOPE_COPY: Record<SpendLimitScope, string> = {
  bucket: "Usage limit reached",
  rolling: "Five-hour usage limit reached",
  pace: "Too much work started at once",
  too_large: "This request is larger than the usage limit allows",
  busy: "Too many calls are running at once",
};

const FALLBACK_LIMIT_TITLE = "Usage limit reached";
const FALLBACK_UNAVAILABLE_TITLE = "Usage limits can't be checked right now";

function isScope(value: unknown): value is SpendLimitScope {
  return typeof value === "string" && (SPEND_LIMIT_SCOPES as readonly string[]).includes(value);
}

function rawErrorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;

  return "";
}

function parseResumeAtMs(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const ms = typeof value === "number" ? value : Date.parse(value);

  return Number.isFinite(ms) ? ms : null;
}

/** True when the error is a spend-guard refusal the usage-limit strip should own. */
export function parseSpendLimitNotice(error: unknown): SpendLimitNotice | null {
  const raw = rawErrorText(error).trim();

  if (!raw) return null;

  try {
    const body = JSON.parse(raw) as {
      code?: unknown;
      safeToResume?: unknown;
      error?: unknown;
      scope?: unknown;
      resumeAt?: unknown;
    };

    if (!body || typeof body !== "object") return null;
    if (body.code !== SPEND_LIMIT_ERROR_CODE && body.code !== SPEND_UNAVAILABLE_ERROR_CODE) {
      return null;
    }

    const scope = isScope(body.scope) ? body.scope : undefined;
    const fromServer = typeof body.error === "string" ? body.error.trim() : "";
    const title =
      fromServer ||
      (body.code === SPEND_UNAVAILABLE_ERROR_CODE
        ? FALLBACK_UNAVAILABLE_TITLE
        : scope
          ? SCOPE_COPY[scope]
          : FALLBACK_LIMIT_TITLE);

    return {
      code: body.code,
      safeToResume: body.safeToResume === true,
      title,
      resumeAtMs: parseResumeAtMs(body.resumeAt),
      scope,
    };
  } catch {
    return null;
  }
}

/** Compact remaining time in the local clock, e.g. "12m", "5h 12m", "1d 2h". */
export function formatResumeRelative(resumeAtMs: number, nowMs: number): string {
  const minutes = Math.max(0, Math.ceil((resumeAtMs - nowMs) / 60_000));
  const days = Math.floor(minutes / 1_440);
  const hours = Math.floor((minutes % 1_440) / 60);
  const mins = minutes % 60;

  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;

  return minutes <= 0 ? "now" : `${mins}m`;
}

function sameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function addLocalDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/** Local wall-clock resume, e.g. "tomorrow at 12:00 AM", "at 3:45 PM". */
export function formatResumeAbsolute(resumeAtMs: number, nowMs: number): string {
  const when = new Date(resumeAtMs);
  const now = new Date(nowMs);
  const time = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(when);

  if (sameLocalDay(when, now)) return `at ${time}`;
  if (sameLocalDay(when, addLocalDays(now, 1))) return `tomorrow at ${time}`;

  const date = new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(when);

  return `${date} at ${time}`;
}

export function formatResumeLine(
  notice: SpendLimitNotice,
  nowMs: number,
  automatic = true
): string | null {
  if (notice.resumeAtMs == null) return null;
  const relative = formatResumeRelative(notice.resumeAtMs, nowMs);
  const absolute = formatResumeAbsolute(notice.resumeAtMs, nowMs);

  if (relative === "now") return automatic ? "Resuming…" : "Ready to try again";
  if (!automatic) return `Available ${absolute}`;

  return `in ${relative} · Resumes ${absolute}`;
}
