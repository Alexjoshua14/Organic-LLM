"use client";

import { useState, useSyncExternalStore } from "react";

import { useOnboarding } from "./onboarding-context";

import { Button } from "@/components/third-party/ui/button";
import { useIsApplePlatform, useOnboardingSnapshot } from "@/hooks/use-onboarding";
import { lessonStatus, type LessonStatus } from "@/lib/onboarding/lesson-state";
import {
  getLessonHostsVersion,
  lessonAvailability,
  lessonUnavailableCopy,
  startLesson,
  subscribeLessonHosts,
} from "@/lib/onboarding/lesson-runtime";
import {
  COMPOSER_LESSON_IDS,
  COMPOSER_LESSONS,
  COMPOSER_TRICKS,
  type ComposerLessonId,
  type ComposerLessonSurface,
} from "@/lib/onboarding/lessons";

const STATUS_LABEL: Record<LessonStatus, string> = {
  "not-yet": "Not tried",
  practising: "Practising",
  learned: "Learned",
};

function whereLabel(surfaces: readonly ComposerLessonSurface[]): string {
  return surfaces.length > 1 ? "Chat and Arcadia" : surfaces[0] === "arcadia" ? "Arcadia" : "Chat";
}

const serverVersion = () => 0;

/**
 * Guide → Composer: every composer lesson with where you are on it, and Show me, which closes
 * the Guide and runs the lesson in the composer on screen. Then the tricks, to read any time.
 */
export function GuideComposerTab({ onHandoff }: { onHandoff: () => void }) {
  const { signedIn } = useOnboarding();
  const { state } = useOnboardingSnapshot();
  const apple = useIsApplePlatform();

  // Re-render when a composer that can run lessons mounts or leaves.
  useSyncExternalStore(subscribeLessonHosts, getLessonHostsVersion, serverVersion);
  const [refused, setRefused] = useState<{ id: ComposerLessonId; text: string } | null>(null);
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

  return (
    <div className="flex flex-col gap-stack-2xl px-5 py-5 sm:px-6">
      <section aria-labelledby="guide-composer-lessons" className="flex flex-col gap-stack-sm">
        <h3 className="text-sm font-medium text-foreground" id="guide-composer-lessons">
          Lessons
        </h3>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Each one appears on the composer’s edge and finishes when you do the thing. You can also
          ask Aion to show you one.
          {noComposer ? " Open a chat to try them." : null}
        </p>
        {/* Why Show me could not run, said once for screen readers; the row shows it too. */}
        <p aria-live="polite" className="sr-only">
          {refused?.text ?? ""}
        </p>
        <ul className="divide-y divide-border/30">
          {COMPOSER_LESSON_IDS.map((id) => {
            const lesson = COMPOSER_LESSONS[id];

            return (
              <li
                key={id}
                className="flex flex-wrap items-center justify-between gap-inline-md py-stack-md first:pt-stack-xs last:pb-0"
                data-composer-lesson-row={id}
              >
                <div className="flex min-w-0 flex-1 flex-col gap-stack-xs">
                  <p className="text-xs font-medium text-muted-foreground">
                    {whereLabel(lesson.surfaces)}
                    {signedIn ? ` · ${STATUS_LABEL[lessonStatus(state, id)]}` : null}
                  </p>
                  <p className="text-sm font-medium text-foreground">{lesson.title}</p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {refused?.id === id ? refused.text : lesson.summary}
                  </p>
                </div>
                {signedIn ? (
                  <Button
                    className="h-11 px-3 text-xs sm:h-8"
                    disabled={noComposer}
                    size="sm"
                    type="button"
                    variant="secondary"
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
          {COMPOSER_TRICKS.map((trick) => (
            <li
              key={trick.id}
              className="flex flex-col gap-stack-xs py-stack-md first:pt-stack-xs last:pb-0"
            >
              <p className="text-xs font-medium text-muted-foreground">
                {whereLabel(trick.surfaces)}
              </p>
              <p className="text-sm font-medium text-foreground">{trick.title}</p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {apple && trick.appleBody ? trick.appleBody : trick.body}
              </p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
