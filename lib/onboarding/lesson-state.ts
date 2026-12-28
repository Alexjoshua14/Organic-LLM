import { COMPOSER_LESSONS, type ComposerLessonDefinition, type ComposerLessonId } from "./lessons";
import {
  IMPLICIT_CLOSES_BEFORE_PERMANENT,
  createLessonRecord,
  recordTipShown,
  type LessonRecord,
  type OnboardingState,
} from "./onboarding-state";

/**
 * Pure reducers for composer lesson progress. Like the rest of onboarding state, each returns the
 * same object when nothing changes: `recordLessonUse` runs on every send, so its common path
 * (already learned, or nothing to count) must cost no write.
 *
 * Mastery: Not yet → Practising (finished, or the skill was seen unprompted) → Learned (the
 * skill keeps showing up on its own: see `LessonMastery`). A slip clears Learned.
 */

/** A use this soon after the lesson was on screen is prompted, so it does not count. */
export const LESSON_QUIET_MS = 10 * 60 * 1000;

/** A lesson may push at most this many times. */
export const LESSON_MAX_SHOWS = 2;

/** Distinct use days kept per lesson: enough for any mastery rule. */
const USE_DAYS_KEPT = 4;

export type LessonStatus = "not-yet" | "practising" | "learned";

/**
 * The lesson's record for its current version. A record from an older version reads as fresh:
 * a version bump means the lesson teaches something new, so shows, closes, completion and
 * mastery all start over. Every reducer writes through this, so what it stores carries the
 * current version.
 */
export function getLessonRecord(state: OnboardingState, id: ComposerLessonId): LessonRecord {
  const { version } = COMPOSER_LESSONS[id];
  const record = state.lessons[id];

  return record && record.version >= version ? record : { ...createLessonRecord(), version };
}

function withRecord(
  state: OnboardingState,
  id: ComposerLessonId,
  record: LessonRecord
): OnboardingState {
  return { ...state, lessons: { ...state.lessons, [id]: record } };
}

/** Finished (done, or seen unprompted) for the lesson's current version. */
export function isLessonCompleted(record: LessonRecord, lesson: ComposerLessonDefinition): boolean {
  return record.completedAt != null && record.version >= lesson.version;
}

/** Declined for the lesson's current version: Esc, or a second implicit close. */
export function isLessonDeclined(record: LessonRecord, lesson: ComposerLessonDefinition): boolean {
  return record.declinedAt != null && record.version >= lesson.version;
}

export function lessonStatus(state: OnboardingState, id: ComposerLessonId): LessonStatus {
  const record = getLessonRecord(state, id);

  if (record.learnedAt != null) return "learned";

  return record.completedAt != null ? "practising" : "not-yet";
}

/**
 * Whether pacing still lets this lesson push. Context (surface, pointer, layout) is separate,
 * except for one question only the caller can answer: `cannotRunHere` names prerequisite lessons
 * this composer could never show (send-key where Enter sends, or on touch). Those count as met,
 * or a lesson that waits on them would never come.
 */
export function lessonMayPush(
  state: OnboardingState,
  id: ComposerLessonId,
  cannotRunHere: (before: ComposerLessonId) => boolean = () => false
): boolean {
  const lesson = COMPOSER_LESSONS[id];

  if (lesson.push === "pull") return false;
  const record = getLessonRecord(state, id);

  if (record.learnedAt != null) return false;
  if (isLessonCompleted(record, lesson) || isLessonDeclined(record, lesson)) return false;
  if (record.shows >= LESSON_MAX_SHOWS) return false;

  return (lesson.after ?? []).every((before) => {
    const other = getLessonRecord(state, before);
    const definition = COMPOSER_LESSONS[before];

    return (
      cannotRunHere(before) ||
      other.learnedAt != null ||
      isLessonCompleted(other, definition) ||
      isLessonDeclined(other, definition)
    );
  });
}

/**
 * A pushed lesson appears: counts the show and logs it in the shared tip log, so tips and
 * lessons share one cooldown and one daily cap. Pulled lessons go through `recordLessonViewed`.
 */
export function recordLessonShown(
  state: OnboardingState,
  id: ComposerLessonId,
  now: number
): OnboardingState {
  const record = getLessonRecord(state, id);
  const next = withRecord(state, id, { ...record, shows: record.shows + 1, lastShownAt: now });

  return recordTipShown(next, now);
}

/** A pulled lesson appears. It spends no push budget; it only marks nearby uses as prompted. */
export function recordLessonViewed(
  state: OnboardingState,
  id: ComposerLessonId,
  now: number
): OnboardingState {
  const record = getLessonRecord(state, id);

  return withRecord(state, id, { ...record, lastShownAt: now });
}

/** Done while the lesson was showing. */
export function completeLesson(
  state: OnboardingState,
  id: ComposerLessonId,
  now: number
): OnboardingState {
  const lesson = COMPOSER_LESSONS[id];
  const record = getLessonRecord(state, id);

  if (isLessonCompleted(record, lesson)) return state;

  return withRecord(state, id, {
    ...record,
    version: lesson.version,
    completedAt: now,
    via: "lesson",
  });
}

/** Esc, or Hide on touch. Permanent for this version. */
export function declineLesson(
  state: OnboardingState,
  id: ComposerLessonId,
  now: number
): OnboardingState {
  const lesson = COMPOSER_LESSONS[id];
  const record = getLessonRecord(state, id);

  if (isLessonCompleted(record, lesson) || isLessonDeclined(record, lesson)) return state;

  return withRecord(state, id, { ...record, version: lesson.version, declinedAt: now });
}

/**
 * A close the person did not ask for (another send, a route or thread change, a layout change).
 * The caller hides the lesson for the tab session; the second one declines it.
 */
export function recordLessonImplicitClose(
  state: OnboardingState,
  id: ComposerLessonId,
  now: number
): OnboardingState {
  const lesson = COMPOSER_LESSONS[id];
  const record = getLessonRecord(state, id);

  if (isLessonCompleted(record, lesson) || isLessonDeclined(record, lesson)) return state;
  const implicitCloses = record.implicitCloses + 1;
  const next = withRecord(state, id, { ...record, implicitCloses });

  return implicitCloses >= IMPLICIT_CLOSES_BEFORE_PERMANENT ? declineLesson(next, id, now) : next;
}

/** Local calendar day, `YYYY-MM-DD`. */
export function localDay(now: number): string {
  const date = new Date(now);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * The skill was used without the lesson on screen (a send from the key, a toggle, /btw…).
 *
 * - Before any lesson finished, it finishes the lesson as `observed`, so it never pushes.
 * - Within `LESSON_QUIET_MS` of the lesson being on screen, it is prompted and not counted.
 * - Otherwise it counts toward Learned. Once Learned, nothing changes (and nothing is written).
 */
export function recordLessonUse(
  state: OnboardingState,
  id: ComposerLessonId,
  now: number
): OnboardingState {
  const lesson = COMPOSER_LESSONS[id];
  const record = getLessonRecord(state, id);

  if (record.learnedAt != null) return state;

  let next = record;

  if (!isLessonCompleted(record, lesson)) {
    next = { ...next, version: lesson.version, completedAt: now, via: "observed" };
  }

  const prompted = record.lastShownAt != null && now - record.lastShownAt < LESSON_QUIET_MS;

  if (!prompted) {
    const day = localDay(now);
    const useDays = next.useDays.includes(day)
      ? next.useDays
      : [...next.useDays, day].slice(-USE_DAYS_KEPT);
    const uses = next.uses + 1;
    const streak = next.streak + 1;
    const { mastery } = lesson;
    const learned =
      uses >= mastery.uses &&
      useDays.length >= mastery.days &&
      (mastery.streak == null || streak >= mastery.streak);

    next = { ...next, uses, useDays, streak, ...(learned ? { learnedAt: now } : {}) };
  }

  return next === record ? state : withRecord(state, id, next);
}

/** The skill was missed (Enter added a line where a send was likely meant). Clears Learned. */
export function recordLessonSlip(
  state: OnboardingState,
  id: ComposerLessonId,
  now: number
): OnboardingState {
  const record = getLessonRecord(state, id);

  return withRecord(state, id, { ...record, streak: 0, learnedAt: undefined, slipAt: now });
}
