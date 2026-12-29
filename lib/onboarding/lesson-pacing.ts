import { COMPOSER_LESSONS, type ComposerLessonId, type ComposerLessonSurface } from "./lessons";
import { lessonMayPush, recordLessonShown } from "./lesson-state";
import { isTipSeen, type OnboardingState } from "./onboarding-state";
import { tipLogBlock } from "./tip-pacing";
import { TIP_TIMING, type TipTiming } from "./tip-timing";

/**
 * When a composer lesson may appear. Context (which composer, which device) applies to pushed
 * and asked-for lessons alike; pacing (tips on, new-account window, cooldown, daily cap, the
 * lesson's own history) applies only to pushed ones.
 */

/** What the composer a lesson would appear in can offer right now. */
export type LessonContext = {
  surface: ComposerLessonSurface;
  /** A fine pointer, so a keyboard is likely. */
  keyboard: boolean;
  /** Plain Enter is the send key, so there is nothing to teach about it. */
  enterSends: boolean;
  /** The thread has an assistant message. */
  hasReply: boolean;
};

export type LessonUnavailableReason =
  | "no-composer"
  | "surface"
  | "keyboard"
  | "enter-sends"
  | "no-reply"
  | "busy"
  | "voice"
  | "blocked";

/** Why this composer cannot show the lesson at all, or null when it can. */
export function lessonContextBlock(
  id: ComposerLessonId,
  context: LessonContext
): LessonUnavailableReason | null {
  const lesson = COMPOSER_LESSONS[id];

  if (!lesson.surfaces.includes(context.surface)) return "surface";
  if (lesson.keyboard && !context.keyboard) return "keyboard";
  if (id === "send-key" && context.enterSends) return "enter-sends";
  if (lesson.needsReply && !context.hasReply) return "no-reply";

  return null;
}

/**
 * Account-level permission for a lesson to push: tips on, the audience window, and the lesson's
 * history. With `context`, a prerequisite this composer can never show counts as met.
 */
export function lessonPushAllowed(
  state: OnboardingState,
  id: ComposerLessonId,
  autoEligible: boolean,
  context?: LessonContext
): boolean {
  const lesson = COMPOSER_LESSONS[id];

  if (!state.tipsEnabled) return false;
  if (lesson.audience === "new" && !autoEligible) return false;
  if (lesson.replacesTip && isTipSeen(state, lesson.replacesTip.id, lesson.replacesTip.version)) {
    return false;
  }

  return lessonMayPush(
    state,
    id,
    (before) => context != null && lessonContextBlock(before, context) != null
  );
}

/**
 * Claims a pushed lesson inside the onboarding write lock: re-checks everything that another tab
 * could have changed (the lesson's history, tips on, the shared cooldown and cap), then counts
 * the show in the lesson and in the shared tip log together. Returns the state unchanged when
 * the claim fails.
 */
export function claimLesson(
  state: OnboardingState,
  id: ComposerLessonId,
  now: number,
  autoEligible: boolean,
  timing: Pick<TipTiming, "cooldownMs" | "maxPerWindow"> = TIP_TIMING,
  context?: LessonContext
): OnboardingState {
  if (!lessonPushAllowed(state, id, autoEligible, context)) return state;
  if (tipLogBlock(state.tipLog, now, timing)) return state;

  return recordLessonShown(state, id, now);
}

/** Session-hidden ids share the tip set, namespaced so a lesson never hides a tip. */
export function lessonSessionKey(id: ComposerLessonId): string {
  return `lesson:${id}`;
}
