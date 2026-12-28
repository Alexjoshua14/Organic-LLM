import { isUntitledStrataTitle } from "@/lib/schemas/strata";

/**
 * Compact library dates: keep today/yesterday precise, shorten older stamps
 * so the meta column stays aligned without wrapping.
 */
export function formatStrataLibraryDate(
  iso: string,
  options?: { now?: Date; locale?: Intl.UnicodeBCP47LocaleIdentifier }
): string {
  const now = options?.now ?? new Date();
  const locale = options?.locale;
  const d = new Date(iso);

  if (Number.isNaN(d.getTime())) return "";

  const time = d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });

  if (sameLocalCalendarDay(d, now)) return `Today · ${time}`;

  const yesterday = new Date(now);

  yesterday.setDate(yesterday.getDate() - 1);
  if (sameLocalCalendarDay(d, yesterday)) return `Yesterday · ${time}`;

  const sameYear = d.getFullYear() === now.getFullYear();

  return d.toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/** Leading mark for a library row — initial when titled, quiet dash when not. */
export function strataLibraryPageGlyph(title: string): string {
  if (isUntitledStrataTitle(title)) return "·";
  const letter = Array.from(title.trim())[0];

  return letter ? letter.toLocaleUpperCase() : "·";
}

function sameLocalCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}
