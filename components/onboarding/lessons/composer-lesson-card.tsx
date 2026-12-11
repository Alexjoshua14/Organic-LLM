"use client";

import { GraduationCap } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

import { glass } from "@/components/design-system/primitives";
import { Button } from "@/components/third-party/ui/button";
import {
  getLessonHostsVersion,
  lessonAvailability,
  lessonUnavailableCopy,
  startLesson,
  subscribeLessonHosts,
} from "@/lib/onboarding/lesson-runtime";
import { COMPOSER_LESSONS } from "@/lib/onboarding/lessons";
import { ShowComposerLessonOutputSchema } from "@/lib/schemas/composer-lessons";
import { cn } from "@/lib/utils";

const serverVersion = () => 0;

/**
 * Aion's answer to "how do I…" for a composer skill: the lesson's title, one line, and Show me.
 * The lesson runs only when Show me is pressed, so re-rendering the thread never replays it.
 * Where it can't run (another surface, a touch device), the card says why instead.
 */
export function ComposerLessonCard({ output }: { output: unknown }) {
  const parsed = ShowComposerLessonOutputSchema.safeParse(output);

  useSyncExternalStore(subscribeLessonHosts, getLessonHostsVersion, serverVersion);
  const [note, setNote] = useState<string | null>(null);

  if (!parsed.success) return null;
  const id = parsed.data.lessonId;
  const lesson = COMPOSER_LESSONS[id];
  const reason = lessonAvailability(id);
  const unavailable = reason === "surface" || reason === "keyboard" || reason === "enter-sends";

  return (
    <div
      className={cn(
        "not-prose flex w-full max-w-md items-center gap-inline-md rounded-xl border border-border/50 px-inset-md py-inset-sm",
        glass({ opaque: true })
      )}
      data-composer-lesson-card={id}
    >
      <GraduationCap aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-stack-xs">
        <p className="text-sm font-medium text-foreground">{lesson.title}</p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {note ?? (unavailable && reason ? lessonUnavailableCopy(reason, id) : lesson.summary)}
        </p>
        {/* Only what Show me answers is announced; the card itself never speaks on its own. */}
        <p aria-live="polite" className="sr-only">
          {note ?? ""}
        </p>
      </div>
      {unavailable ? null : (
        <Button
          className="h-11 shrink-0 px-3 text-xs sm:h-8"
          size="sm"
          type="button"
          variant="secondary"
          onClick={() => {
            const result = startLesson(id, "aion");

            setNote(result.ok ? null : lessonUnavailableCopy(result.reason, id));
          }}
        >
          Show me
        </Button>
      )}
    </div>
  );
}
