import { describe, expect, test } from "bun:test";

import { getChatErrorMessage } from "@/lib/chat/error-messages";
import {
  formatResumeAbsolute,
  formatResumeLine,
  formatResumeRelative,
  parseSpendLimitNotice,
} from "@/lib/chat/spend-limit-client";

const body = (value: Record<string, unknown>) => new Error(JSON.stringify(value));

describe("parseSpendLimitNotice", () => {
  test("reads spend_limit JSON with resumeAt", () => {
    const notice = parseSpendLimitNotice(
      body({
        error: "Usage limit reached",
        status: 429,
        code: "spend_limit",
        scope: "bucket",
        resumeAt: "2026-12-14T08:00:00.000Z",
      })
    );

    expect(notice?.code).toBe("spend_limit");
    expect(notice?.title).toBe("Usage limit reached");
    expect(notice?.scope).toBe("bucket");
    expect(notice?.resumeAtMs).toBe(Date.parse("2026-12-14T08:00:00.000Z"));
  });

  test("reads spend_unavailable without a resume clock", () => {
    const notice = parseSpendLimitNotice(
      body({
        error: "Usage limits can't be checked right now",
        status: 503,
        code: "spend_unavailable",
      })
    );

    expect(notice?.code).toBe("spend_unavailable");
    expect(notice?.resumeAtMs).toBeNull();
  });

  test("fills title from scope when the server omits error copy", () => {
    const notice = parseSpendLimitNotice(
      body({ status: 429, code: "spend_limit", scope: "rolling" })
    );

    expect(notice?.title).toBe("Five-hour usage limit reached");
  });

  test("ignores plan_limit and plain text", () => {
    expect(parseSpendLimitNotice(body({ code: "plan_limit", error: "x" }))).toBeNull();
    expect(parseSpendLimitNotice(new Error("Rate limit reached"))).toBeNull();
    expect(parseSpendLimitNotice(undefined)).toBeNull();
  });

  test("drops an unparseable resumeAt", () => {
    const notice = parseSpendLimitNotice(
      body({ code: "spend_limit", error: "Usage limit reached", resumeAt: "soon" })
    );

    expect(notice?.resumeAtMs).toBeNull();
  });
});

describe("resume copy", () => {
  test("formats relative remaining time", () => {
    const now = Date.parse("2026-12-13T10:00:00.000-08:00");

    expect(formatResumeRelative(now, now)).toBe("now");
    expect(formatResumeRelative(now + 45_000, now)).toBe("1m");
    expect(formatResumeRelative(now + 12 * 60_000, now)).toBe("12m");
    expect(formatResumeRelative(now + (5 * 60 + 12) * 60_000, now)).toBe("5h 12m");
    expect(formatResumeRelative(now + 26 * 60 * 60_000, now)).toBe("1d 2h");
  });

  test("formats an absolute local clock with today and tomorrow", () => {
    const now = Date.parse("2026-12-13T10:00:00.000");
    const laterToday = Date.parse("2026-12-13T15:45:00.000");
    const tomorrow = Date.parse("2026-12-14T00:00:00.000");

    expect(formatResumeAbsolute(laterToday, now)).toMatch(/^at /);
    expect(formatResumeAbsolute(tomorrow, now)).toMatch(/^tomorrow at /);
  });

  test("joins relative and absolute resume copy", () => {
    const now = Date.parse("2026-12-13T10:00:00.000");
    const line = formatResumeLine(
      {
        code: "spend_limit",
        title: "Usage limit reached",
        resumeAtMs: now + 12 * 60_000,
      },
      now
    );

    expect(line).toMatch(/^in 12m · Resumes /);
  });
});

describe("getChatErrorMessage spend codes", () => {
  test("spend_limit uses the server title, not the generic 429", () => {
    expect(
      getChatErrorMessage(
        body({ status: 429, code: "spend_limit", error: "Five-hour usage limit reached" })
      )
    ).toBe("Five-hour usage limit reached");
  });
});
