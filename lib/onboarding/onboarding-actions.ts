import { claimLesson, lessonSessionKey, type LessonContext } from "./lesson-pacing";
import {
  completeLesson,
  declineLesson,
  recordLessonImplicitClose,
  recordLessonSlip,
  recordLessonUse,
  recordLessonViewed,
} from "./lesson-state";
import {
  clearSessionHiddenTips,
  getOnboardingSnapshot,
  hideTipForSession,
  updateOnboardingState,
} from "./onboarding-store";
import { type ComposerLessonId } from "./lessons";
import {
  completeChecklistStep,
  dismissWelcome,
  markTipSeen,
  recordImplicitTipClose,
  recordTipShown,
  replayOnboarding,
  setChecklistHidden,
  setTipsEnabled,
  type ChecklistStepId,
  type OnboardingState,
  type TipOutcome,
} from "./onboarding-state";

/**
 * Side-effecting onboarding actions for components. Each is a no-op until an account is connected
 * (see `connectOnboardingStore`), so call sites never need to check auth first.
 */
export const onboardingActions = {
  tipSeen(id: string, version: number, outcome: TipOutcome, userId?: string) {
    return updateOnboardingState(
      (state) => markTipSeen(state, id, version, outcome, Date.now()),
      userId
    );
  },

  /** Hides the tip for this tab session; the second implicit close is permanent. */
  tipClosedImplicitly(id: string, version: number, userId = getOnboardingSnapshot().userId) {
    if (!userId || getOnboardingSnapshot().userId !== userId) return;
    hideTipForSession(id);
    void updateOnboardingState(
      (state) => recordImplicitTipClose(state, id, version, Date.now()),
      userId
    );
  },

  claimTip(userId: string, eligible: (state: OnboardingState, now: number) => boolean) {
    return updateOnboardingState((state) => {
      const now = Date.now();

      return eligible(state, now) ? recordTipShown(state, now) : state;
    }, userId);
  },

  setTipsEnabled(enabled: boolean, userId?: string) {
    return updateOnboardingState((state) => setTipsEnabled(state, enabled), userId);
  },

  dismissWelcome() {
    return updateOnboardingState((state) => dismissWelcome(state, Date.now()));
  },

  completeStep(step: ChecklistStepId, userId?: string | null) {
    return updateOnboardingState((state) => completeChecklistStep(state, step, Date.now()), userId);
  },

  setChecklistHidden(hidden: boolean) {
    return updateOnboardingState((state) => setChecklistHidden(state, hidden, Date.now()));
  },

  /**
   * Claims a pushed lesson under the write lock (see `claimLesson`). `stillValid` re-checks
   * the page (the composer is still idle, nothing opened) at the moment of the claim. `context`
   * is the composer's, so prerequisites it can never show count as met.
   */
  claimLesson(
    userId: string,
    id: ComposerLessonId,
    autoEligible: boolean,
    stillValid: () => boolean,
    context?: LessonContext
  ) {
    return updateOnboardingState((state) => {
      if (!stillValid()) return state;

      return claimLesson(state, id, Date.now(), autoEligible, undefined, context);
    }, userId);
  },

  lessonViewed(id: ComposerLessonId, userId?: string) {
    return updateOnboardingState((state) => recordLessonViewed(state, id, Date.now()), userId);
  },

  lessonCompleted(id: ComposerLessonId, userId?: string) {
    return updateOnboardingState((state) => completeLesson(state, id, Date.now()), userId);
  },

  lessonDeclined(id: ComposerLessonId, userId?: string) {
    return updateOnboardingState((state) => declineLesson(state, id, Date.now()), userId);
  },

  /** Hides the lesson for this tab session; the second implicit close declines it. */
  lessonClosedImplicitly(id: ComposerLessonId, userId = getOnboardingSnapshot().userId) {
    if (!userId || getOnboardingSnapshot().userId !== userId) return;
    hideTipForSession(lessonSessionKey(id));
    void updateOnboardingState((state) => recordLessonImplicitClose(state, id, Date.now()), userId);
  },

  lessonUsed(id: ComposerLessonId, userId?: string) {
    return updateOnboardingState((state) => recordLessonUse(state, id, Date.now()), userId);
  },

  lessonSlipped(id: ComposerLessonId, userId?: string) {
    return updateOnboardingState((state) => recordLessonSlip(state, id, Date.now()), userId);
  },

  replay() {
    clearSessionHiddenTips();

    return updateOnboardingState((state) => replayOnboarding(state, Date.now()));
  },
};
