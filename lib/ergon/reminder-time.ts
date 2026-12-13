/**
 * Turns a reminder request into one absolute instant.
 *
 * The model never does offset arithmetic: it passes the wall time the user said plus an IANA
 * time zone, or a number of minutes from now. Daylight-saving gaps are rejected rather than
 * silently shifted.
 */

/** Furthest a relative reminder can be set: two years. */
export const REMINDER_MAX_MINUTES = 2 * 366 * 24 * 60;

const WALL_TIME = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(?::\d\d(?:\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)?$/;
const DAY_MS = 24 * 60 * 60_000;

export type ReminderTimeResult =
  | { ok: true; iso: string; timeZone: string | null; note?: string }
  | { ok: false; error: string };

export function parseTimeZone(value: string | null | undefined): string | null {
  const zone = value?.trim();

  // Intl also accepts raw offsets such as "+05:00", which carry no daylight-saving rules.
  if (!zone || /^[+-]/.test(zone)) return null;

  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });

    return zone;
  } catch {
    return null;
  }
}

/** The zone's offset from UTC, in milliseconds, at `instant`. */
function zoneOffsetMs(timeZone: string, instant: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instant));
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  const wall = Date.UTC(
    read("year"),
    read("month") - 1,
    read("day"),
    read("hour"),
    read("minute"),
    read("second")
  );

  return wall - Math.floor(instant / 1000) * 1000;
}

function offsetMinutes(suffix: string): number {
  if (suffix === "Z") return 0;
  const sign = suffix.startsWith("-") ? -1 : 1;

  return sign * (Number(suffix.slice(1, 3)) * 60 + Number(suffix.slice(4, 6)));
}

/** `2026-12-14 16:00` style fields as if they were UTC, or null for an impossible date. */
function wallAsUtc(match: RegExpExecArray): number | null {
  const [year, month, day, hour, minute] = match.slice(1, 6).map(Number) as number[];
  const value = Date.UTC(year!, month! - 1, day!, hour!, minute!);
  const check = new Date(value);

  return check.getUTCFullYear() === year &&
    check.getUTCMonth() === month! - 1 &&
    check.getUTCDate() === day &&
    check.getUTCHours() === hour &&
    check.getUTCMinutes() === minute
    ? value
    : null;
}

export function formatInTimeZone(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(iso));
}

export function resolveReminderTime(args: {
  at?: string;
  inMinutes?: number;
  /** A zone named in the request; wins over the browser's. */
  timeZone?: string;
  userTimeZone?: string | null;
  now: Date;
}): ReminderTimeResult {
  const requested = args.timeZone?.trim();

  if (requested && !parseTimeZone(requested)) {
    return {
      ok: false,
      error: `"${requested}" is not an IANA time zone. Use a name such as America/Los_Angeles.`,
    };
  }

  const zone = parseTimeZone(requested) ?? parseTimeZone(args.userTimeZone);
  const at = args.at?.trim();

  if (Boolean(at) === (args.inMinutes !== undefined)) {
    return { ok: false, error: "Give exactly one of `at` or `inMinutes`." };
  }

  if (args.inMinutes !== undefined) {
    const minutes = args.inMinutes;

    if (!Number.isInteger(minutes) || minutes < 1 || minutes > REMINDER_MAX_MINUTES) {
      return {
        ok: false,
        error: `inMinutes must be a whole number from 1 to ${REMINDER_MAX_MINUTES}. Past times are not allowed.`,
      };
    }

    return {
      ok: true,
      iso: new Date(args.now.getTime() + minutes * 60_000).toISOString(),
      timeZone: zone,
    };
  }

  const match = WALL_TIME.exec(at!);
  const wall = match ? wallAsUtc(match) : null;

  if (!match || wall === null) {
    return {
      ok: false,
      error: `"${at}" is not a valid time. Use YYYY-MM-DDTHH:mm, optionally with Z or an offset.`,
    };
  }

  const suffix = match[6];
  let instant: number;
  let note: string | undefined;

  if (suffix) {
    instant = wall - offsetMinutes(suffix) * 60_000;

    if (suffix !== "Z" && zone && zoneOffsetMs(zone, instant) !== offsetMinutes(suffix) * 60_000) {
      return {
        ok: false,
        error: `Offset ${suffix} does not match ${zone} on that date. Pass the local time without an offset, or name the right timeZone.`,
      };
    }
  } else {
    if (!zone) {
      return {
        ok: false,
        error:
          "The user's time zone is unknown. Ask which time zone they mean, then pass it as timeZone. Do not guess.",
      };
    }

    const candidates = [wall - DAY_MS, wall + DAY_MS]
      .map((probe) => wall - zoneOffsetMs(zone, probe))
      .filter((candidate) => zoneOffsetMs(zone, candidate) === wall - candidate);
    const distinct = [...new Set(candidates)].sort((a, b) => a - b);

    if (distinct.length === 0) {
      return {
        ok: false,
        error: `${at} does not exist in ${zone}: clocks skip over it. Choose another time.`,
      };
    }
    instant = distinct[0]!;
    if (distinct.length > 1) {
      note = `${at} happens twice in ${zone}; the earlier one was chosen.`;
    }
  }

  if (instant <= args.now.getTime()) {
    return {
      ok: false,
      error: `That time is in the past (${new Date(instant).toISOString()}). Choose a future time.`,
    };
  }

  return { ok: true, iso: new Date(instant).toISOString(), timeZone: zone, note };
}

/** One line for the system prompt. Only the zone and local date, so the prompt cache holds. */
export function reminderTimeInstructions(
  userTimeZone: string | null | undefined,
  now: Date = new Date()
): string {
  const zone = parseTimeZone(userTimeZone);

  if (!zone) {
    return "The user's time zone is unknown: for a clock time or calendar day, ask which time zone they mean. Relative requests (in 2 days) can use inMinutes.";
  }

  const date = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(now);

  return `The user's time zone (from their browser) is ${zone}; their local date is ${date}.`;
}
