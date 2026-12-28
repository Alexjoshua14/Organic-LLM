"use client";

import "./lessons/composer-lessons.css";

import { useState, useSyncExternalStore, type CSSProperties } from "react";

import { GuideDisclosure } from "./guide-disclosure";
import { useOnboarding } from "./onboarding-context";

import { Button } from "@/components/third-party/ui/button";
import { useSubmitOnEnter } from "@/hooks/use-mobile";
import { useIsApplePlatform, useOnboardingSnapshot } from "@/hooks/use-onboarding";
import { lessonStatus, type LessonStatus } from "@/lib/onboarding/lesson-state";
import {
  getLessonHostsVersion,
  lessonAvailability,
  lessonUnavailableCopy,
  startLesson,
  startLessonRun,
  subscribeLessonHosts,
} from "@/lib/onboarding/lesson-runtime";
import { lessonMotionStyle } from "@/lib/onboarding/lesson-motion";
import {
  COMPOSER_LESSON_IDS,
  COMPOSER_LESSONS,
  COMPOSER_TRICKS,
  type ComposerLessonId,
} from "@/lib/onboarding/lessons";

/** Status as a dot, never as words on screen; screen readers get the word. */
const STATUS_DOT: Record<LessonStatus, { state: string; label: string }> = {
  "not-yet": { state: "next", label: "Not tried" },
  practising: { state: "current", label: "Practising" },
  learned: { state: "done", label: "Learned" },
};

const serverVersion = () => 0;

/**
 * Guide → Composer: Start runs every lesson on the composer below, one after another. Each
 * lesson can also be run on its own. Then the tricks, folded to their titles.
 */
export function GuideComposerTab({ onHandoff }: { onHandoff: () => void }) {
  const { signedIn } = useOnboarding();
  const { state } = useOnboardingSnapshot();
  const apple = useIsApplePlatform();
  // On touch, Return adds a line and Send sends: nothing here teaches a key there.
  const keyboard = useSubmitOnEnter();
  const lessonIds = COMPOSER_LESSON_IDS.filter((id) => keyboard || !COMPOSER_LESSONS[id].keyboard);
  const tricks = COMPOSER_TRICKS.filter((trick) => keyboard || !trick.keyboard);

  // Re-render when a composer that can run lessons mounts or leaves.
  useSyncExternalStore(subscribeLessonHosts, getLessonHostsVersion, serverVersion);
  const [refused, setRefused] = useState<{ id: ComposerLessonId | "run"; text: string } | null>(
    null
  );
  const noComposer =
    signedIn && COMPOSER_LESSON_IDS.every((id) => lessonAvailability(id) === "no-composer");

  function showMe(id: ComposerLessonId) {
    const reason = lessonAvailability(id);

    if (reason) {
      setRefused({ id, text: lessonUnavailableCopy(reason, id) });

      return;
    }
    setRefused(null);
    onHandoff();
    // The lesson waits for the Guide to finish closing (see `LESSON_PULL_WAIT_MS`).
    const result = startLesson(id, "guide");

    if (!result.ok) setRefused({ id, text: lessonUnavailableCopy(result.reason, id) });
  }

  function startRun() {
    const reasons = COMPOSER_LESSON_IDS.map((id) => lessonAvailability(id));
    const reason = reasons.every(Boolean) ? reasons[0] : null;

    if (reason) {
      setRefused({ id: "run", text: lessonUnavailableCopy(reason, "search-memory") });

      return;
    }
    setRefused(null);
    onHandoff();
    const result = startLessonRun();

    if (!result.ok) {
      setRefused({ id: "run", text: lessonUnavailableCopy(result.reason, "search-memory") });
    }
  }

  return (
    <div className="flex flex-col gap-stack-2xl px-5 py-5 sm:px-6">
      <section aria-labelledby="guide-composer-lessons" className="flex flex-col gap-stack-sm">
        <div className="flex items-center justify-between gap-inline-sm">
          <h3 className="text-sm font-medium text-foreground" id="guide-composer-lessons">
            Lessons
          </h3>
          {signedIn ? (
            <Button
              className="h-11 px-3 text-xs sm:h-8"
              disabled={noComposer}
              size="sm"
              type="button"
              variant="secondary"
              onClick={startRun}
            >
              Start lessons
            </Button>
          ) : null}
        </div>
        {/* Why a lesson could not run, said once for screen readers; the row shows it too. */}
        <p aria-live="polite" className="sr-only">
          {refused?.text ?? ""}
        </p>
        {noComposer || refused?.id === "run" ? (
          <p className="text-xs text-muted-foreground">
            {refused?.id === "run" ? refused.text : "Open a chat to try them."}
          </p>
        ) : null}
        <ul
          className="divide-y divide-border/30 rounded-xl border border-border/50 px-inset-md"
          style={lessonMotionStyle() as CSSProperties}
        >
          {lessonIds.map((id) => {
            const lesson = COMPOSER_LESSONS[id];
            const status = STATUS_DOT[lessonStatus(state, id)];

            return (
              <li
                key={id}
                className="flex items-center gap-inline-md py-stack-sm"
                data-composer-lesson-row={id}
              >
                {signedIn ? (
                  <span aria-hidden className="composer-lesson-dot" data-state={status.state} />
                ) : null}
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-foreground">
                    {lesson.title}
                    {signedIn ? <span className="sr-only">, {status.label}</span> : null}
                  </p>
                  {refused?.id === id ? (
                    <p className="text-xs text-muted-foreground">{refused.text}</p>
                  ) : null}
                </div>
                {signedIn ? (
                  <Button
                    className="h-11 px-3 text-xs sm:h-8"
                    disabled={noComposer}
                    size="sm"
                    type="button"
                    variant="ghost"
                    onClick={() => showMe(id)}
                  >
                    Show me
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="guide-composer-tricks" className="flex flex-col gap-stack-sm">
        <h3 className="text-sm font-medium text-foreground" id="guide-composer-tricks">
          Tricks
        </h3>
        <ul className="divide-y divide-border/30">
          {tricks.map((trick) => (
            <li key={trick.id}>
              <GuideDisclosure title={trick.title}>
                {apple && trick.appleBody ? trick.appleBody : trick.body}
              </GuideDisclosure>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
