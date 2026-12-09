"use client";

import { BrainCircuit, GlobeIcon } from "lucide-react";
import { useState } from "react";

import { ComposerToolChip } from "@/components/chat/composer-tool-chip";
import { homeComposerGlassSurface } from "@/components/design-system/primitives";
import { ComposerLessonLayer } from "@/components/onboarding/lessons/composer-lesson-layer";
import { Button } from "@/components/third-party/ui/button";
import { useOnboardingSnapshot } from "@/hooks/use-onboarding";
import { resolveSubmitBinding } from "@/lib/core-input/submit-binding";
import { createComposerSignals } from "@/lib/onboarding/composer-signals";
import { lessonStatus } from "@/lib/onboarding/lesson-state";
import { startLesson, lessonUnavailableCopy } from "@/lib/onboarding/lesson-runtime";
import {
  COMPOSER_LESSON_IDS,
  COMPOSER_LESSONS,
  type ComposerLessonSurface,
} from "@/lib/onboarding/lessons";
import { onboardingActions } from "@/lib/onboarding/onboarding-actions";
import { cn } from "@/lib/utils";

const SHIFT_ENTER = resolveSubmitBinding(undefined);

/**
 * Composer lessons on a stand-in composer: the real lesson layer, the real chips (so the Lumen
 * cue is the shipped one) and your real lesson progress. Shift+Enter "sends"; Enter adds a line.
 */
export function ComposerOnboardingLab() {
  const onboarding = useOnboardingSnapshot();
  const [signals] = useState(createComposerSignals);
  const [surface, setSurface] = useState<ComposerLessonSurface>("arcadia");
  const [status, setStatus] = useState("ready");
  const [search, setSearch] = useState(true);
  const [memory, setMemory] = useState(true);
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState<string | null>(null);

  const send = (via: "key" | "button") => {
    if (!draft.trim()) return;
    signals.emit({ type: "sent", via, text: draft });
    setDraft("");
    setStatus("streaming");
    // A pretend reply lands a moment later.
    window.setTimeout(() => setStatus("ready"), 600);
  };

  const toggle = (field: "webSearch" | "memories") => {
    const next = field === "webSearch" ? !search : !memory;

    if (field === "webSearch") setSearch(next);
    else setMemory(next);
    signals.emit({ type: "toggle", field, on: next });
  };

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-stack-2xl px-inset-xl py-inset-2xl">
      <header className="flex flex-col gap-stack-xs">
        <h1 className="font-commissioner text-2xl font-light tracking-wide">Composer lessons</h1>
        <p className="text-sm text-muted-foreground">
          The real lesson layer on a stand-in composer. Progress here is your real progress.
        </p>
      </header>

      {onboarding.status !== "ready" ? (
        <p className="text-sm text-muted-foreground">Sign in to run lessons.</p>
      ) : null}

      <section className="flex flex-wrap gap-inline-sm" aria-label="Lab controls">
        <Button
          size="sm"
          type="button"
          variant="secondary"
          onClick={() => setSurface(surface === "arcadia" ? "chat" : "arcadia")}
        >
          Surface: {surface === "arcadia" ? "Arcadia" : "Chat"}
        </Button>
        <Button
          size="sm"
          type="button"
          variant="secondary"
          onClick={() => {
            setStatus("streaming");
            window.setTimeout(() => setStatus("ready"), 300);
          }}
        >
          Land a reply
        </Button>
        <Button
          size="sm"
          type="button"
          variant="secondary"
          onClick={() => onboardingActions.replay()}
        >
          Reset lessons
        </Button>
      </section>

      <section className="flex flex-col gap-stack-sm" aria-label="Lessons">
        {COMPOSER_LESSON_IDS.map((id) => (
          <div key={id} className="flex items-center justify-between gap-inline-md text-sm">
            <span>
              {COMPOSER_LESSONS[id].title}
              <span className="text-muted-foreground">
                {" · "}
                {lessonStatus(onboarding.state, id)}
              </span>
            </span>
            <Button
              size="sm"
              type="button"
              variant="secondary"
              onClick={() => {
                const result = startLesson(id, "guide");

                setNote(result.ok ? null : lessonUnavailableCopy(result.reason, id));
              }}
            >
              Show me
            </Button>
          </div>
        ))}
        {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
      </section>

      <div className="relative z-40 mt-stack-4xl w-full" data-core-input-root="">
        <div className="contents" data-core-input-panel-slot="" />
        <form
          className="relative z-10"
          onSubmit={(event) => {
            event.preventDefault();
            send("button");
          }}
        >
          <div
            className={cn(homeComposerGlassSurface, "flex flex-col gap-stack-sm p-inset-md")}
            data-prompt-input-shell=""
          >
            <textarea
              aria-label="Message"
              className="organic-focus min-h-16 w-full resize-none bg-transparent text-sm outline-none"
              name="message"
              placeholder={
                surface === "arcadia" ? "Enter adds a line. Shift+Enter sends." : "Message"
              }
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                const sendsHere = surface === "arcadia" ? event.shiftKey : !event.shiftKey;

                if (!sendsHere) return;
                event.preventDefault();
                send("key");
              }}
            />
            <div className="flex items-center gap-inline-sm">
              <ComposerToolChip
                active={search}
                aria-label={search ? "Web search on" : "Web search off"}
                chip="search"
                onClick={() => toggle("webSearch")}
              >
                <GlobeIcon className="size-4" />
              </ComposerToolChip>
              <ComposerToolChip
                active={memory}
                aria-label={memory ? "Memory on" : "Memory off"}
                chip="memory"
                onClick={() => toggle("memories")}
              >
                <BrainCircuit className="size-4" />
              </ComposerToolChip>
              <Button
                className="ml-auto"
                size="sm"
                type="button"
                variant="ghost"
                onClick={() => signals.emit({ type: "thread-reference" })}
              >
                Attach a thread
              </Button>
              <Button size="sm" type="submit">
                Send
              </Button>
            </div>
          </div>
        </form>
        <ComposerLessonLayer
          binding={surface === "arcadia" ? SHIFT_ENTER : undefined}
          condensed={false}
          draftEmpty={draft.trim().length === 0}
          hasReply
          signals={signals}
          status={status}
          surface={surface}
          threadKey="lab"
        />
      </div>
    </main>
  );
}
