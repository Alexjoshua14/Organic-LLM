import { describe, expect, test } from "bun:test";

import {
  formatStrataLibraryDate,
  strataLibraryPageGlyph,
} from "@/lib/strata/library-presentation";
import { STRATA_DEFAULT_UNTITLED_TITLE } from "@/lib/schemas/strata";

describe("formatStrataLibraryDate", () => {
  const now = new Date("2026-12-13T20:00:00");

  test("labels today and yesterday with time", () => {
    expect(formatStrataLibraryDate("2026-12-13T15:16:00", { now, locale: "en-US" })).toBe(
      "Today · 3:16 PM"
    );
    expect(formatStrataLibraryDate("2026-12-12T09:05:00", { now, locale: "en-US" })).toBe(
      "Yesterday · 9:05 AM"
    );
  });

  test("shortens older same-year dates", () => {
    expect(formatStrataLibraryDate("2026-03-04T12:00:00", { now, locale: "en-US" })).toBe(
      "Mar 4"
    );
  });

  test("includes the year when it differs", () => {
    expect(formatStrataLibraryDate("2025-03-04T12:00:00", { now, locale: "en-US" })).toBe(
      "Mar 4, 2025"
    );
  });

  test("returns empty for invalid input", () => {
    expect(formatStrataLibraryDate("not-a-date", { now })).toBe("");
  });
});

describe("strataLibraryPageGlyph", () => {
  test("uses a quiet mark for untitled pages", () => {
    expect(strataLibraryPageGlyph(STRATA_DEFAULT_UNTITLED_TITLE)).toBe("·");
    expect(strataLibraryPageGlyph("")).toBe("·");
  });

  test("takes the first letter of a titled page", () => {
    expect(strataLibraryPageGlyph("Harbor notes")).toBe("H");
    expect(strataLibraryPageGlyph("  alpha")).toBe("A");
  });
});
