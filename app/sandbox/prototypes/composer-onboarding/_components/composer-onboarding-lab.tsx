"use client";

import type { ComponentProps } from "react";
import type { ChatModel } from "@/lib/schemas/chat";
import type { ChatEffortLevel } from "@/lib/schemas/chat-effort";

import { useEffect, useMemo, useRef, useState } from "react";

import { LAB_COMPOSER_PREF_KEYS } from "../../core-input/_lib/lab-state";
import { useSimulatedChat } from "../../core-input/_lib/use-simulated-chat";

import { SPEAK_HEADER_CLEARANCE } from "@/app/speak/_components/speak-chrome-clearance";
import { CoreInput } from "@/components/chat/core-input";
import { glass } from "@/components/design-system/primitives";
import { Button } from "@/components/third-party/ui/button";
import { useOnboardingSnapshot } from "@/hooks/use-onboarding";
import { useSubmitBinding } from "@/hooks/use-submit-binding";
import { DEFAULT_COMPOSER_EFFORT, DEFAULT_COMPOSER_MODEL } from "@/lib/chat/composer-tool-defaults";
import { lessonUnavailableCopy, startLessonRun } from "@/lib/onboarding/lesson-runtime";
import { onboardingActions } from "@/lib/onboarding/onboarding-actions";
import { cn } from "@/lib/utils";

type CoreInputProps = ComponentProps<typeof CoreInput>;
type Surface = "arcadia" | "chat";
type Message = { id: string; role: "user" | "assistant" | "aside"; text: string };

/** Synthetic only: the lab never shows anyone's real messages. */
const OPENING: Message[] = [
  { id: "opening-user", role: "user", text: "What should I plant on a shady balcony?" },
  {
    id: "opening-assistant",
    role: "assistant",
    text: "Ferns, hostas and mint all do well in shade. Start with mint: it forgives a missed watering.",
  },
];

const LAB_REPLY = "A stand-in reply. Nothing was sent anywhere.";

/** A synthetic thread pointer for the paste path of the thread lesson. */
const SAMPLE_THREAD = "[thread:00000000-0000-4000-8000-000000000000]";

/**
 * Composer lessons in place: the shipped CoreInput, docked at the bottom the way Chat and
 * Arcadia dock it, running its own lesson layer on your real lesson progress. Sends are
 * simulated. Start runs every lesson this surface can teach, one after another.
 */
export function ComposerOnboardingLab() {
  const onboarding = useOnboardingSnapshot();
  const chat = useSimulatedChat({ outcome: "complete" });
  const arcadiaBinding = useSubmitBinding();
  const [surface, setSurface] = useState<Surface>("arcadia");
  const [messages, setMessages] = useState<Message[]>(OPENING);
  const [note, setNote] = useState<string | null>(null);
  const modelRef = useRef<ChatModel>(DEFAULT_COMPOSER_MODEL);
  const effortRef = useRef<ChatEffortLevel>(DEFAULT_COMPOSER_EFFORT);
  const useWebSearchRef = useRef(false);
  const useMemoriesRef = useRef(true);
  const threadEndRef = useRef<HTMLDivElement>(null);
  const previousStatus = useRef(chat.status);

  // The pretend reply lands when the simulated stream finishes.
  useEffect(() => {
    const was = previousStatus.current;

    previousStatus.current = chat.status;
    if (was === "streaming" && chat.status === "ready") {
      setMessages((current) => [
        ...current,
        { id: `reply-${current.length}`, role: "assistant", text: LAB_REPLY },
      ]);
    }
  }, [chat.status]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const sendMessage = ((message?: { text?: string; files?: unknown[] }) => {
    const text = message?.text?.trim();

    if (text) {
      setMessages((current) => [...current, { id: `user-${current.length}`, role: "user", text }]);
    }

    return chat.sendMessage(message);
  }) as CoreInputProps["sendMessage"];

  const slashCommands = useMemo(
    () => ({
      btw: (question: string) => {
        setMessages((current) => [
          ...current,
          { id: `aside-${current.length}`, role: "aside", text: question || "/btw" },
        ]);
      },
    }),
    []
  );

  const start = () => {
    const result = startLessonRun();

    setNote(result.ok ? null : lessonUnavailableCopy(result.reason, "send-key"));
  };

  return (
    <div className="flex h-dvh flex-col">
      {/* The app's sidebar toggle and top-right controls float over the page; clear them both. */}
      <header
        className={cn(
          SPEAK_HEADER_CLEARANCE,
          "flex shrink-0 flex-wrap items-center justify-between gap-inline-md pb-inset-md"
        )}
      >
        <h1 className="font-commissioner text-lg font-light tracking-wide">Composer lessons</h1>
        <div
          aria-label="Lab controls"
          className="flex flex-wrap items-center gap-inline-sm"
          role="group"
        >
          <div className="flex items-center gap-inline-xs" role="group" aria-label="Surface">
            {(["arcadia", "chat"] as const).map((value) => (
              <Button
                key={value}
                aria-pressed={surface === value}
                size="sm"
                type="button"
                variant={surface === value ? "secondary" : "ghost"}
                onClick={() => setSurface(value)}
              >
                {value === "arcadia" ? "Arcadia" : "Chat"}
              </Button>
            ))}
          </div>
          <Button
            size="sm"
            type="button"
            variant="ghost"
            onClick={() => void navigator.clipboard?.writeText(SAMPLE_THREAD)}
          >
            Copy a sample thread
          </Button>
          <Button
            size="sm"
            type="button"
            variant="ghost"
            onClick={() => onboardingActions.replay()}
          >
            Reset
          </Button>
          <Button
            disabled={onboarding.status !== "ready"}
            size="sm"
            type="button"
            variant="secondary"
            onClick={start}
          >
            Start lessons
          </Button>
        </div>
      </header>
      <p aria-live="polite" className="px-inset-xl text-xs text-muted-foreground">
        {onboarding.status !== "ready" ? "Sign in to run lessons." : (note ?? "")}
      </p>

      <main className="min-h-0 flex-1 overflow-y-auto">
        <ol className="mx-auto flex w-full max-w-4xl flex-col gap-stack-lg px-inset-xl py-inset-lg sm:px-inset-2xl">
          {messages.map((message) =>
            message.role === "user" ? (
              <li key={message.id} className="w-fit max-w-4/5 self-end">
                <p className={cn(glass(), "rounded-lg p-inset-md text-sm text-foreground")}>
                  {message.text}
                </p>
              </li>
            ) : (
              <li
                key={message.id}
                className={cn(
                  "max-w-4/5 text-sm",
                  message.role === "aside" ? "text-muted-foreground" : "text-foreground"
                )}
              >
                {message.role === "aside" ? `Asked on the side: ${message.text}` : message.text}
              </li>
            )
          )}
        </ol>
        <div ref={threadEndRef} />
      </main>

      {/* The composer dock, as Chat and Arcadia lay it out (`components/chat/chat.tsx`). */}
      <div className="flex w-full shrink-0 flex-col gap-2 px-4 pb-1 sm:px-7 md:pb-4">
        <div className="relative mx-auto flex w-full max-w-4xl flex-col gap-2">
          <CoreInput
            // A new surface is a new composer: its lessons, send key and prefs start fresh.
            key={surface}
            clearError={chat.clearError}
            defaultEffort={DEFAULT_COMPOSER_EFFORT}
            defaultModel={DEFAULT_COMPOSER_MODEL}
            effortLocalStorageKey={LAB_COMPOSER_PREF_KEYS.effort}
            effortRef={effortRef}
            error={chat.error}
            experience={surface === "arcadia" ? "arcadia" : undefined}
            lessons={{
              surface,
              hasReply: messages.some((message) => message.role === "assistant"),
            }}
            memoryLocalStorageKey={LAB_COMPOSER_PREF_KEYS.memories}
            modelLocalStorageKey={LAB_COMPOSER_PREF_KEYS.model}
            modelRef={modelRef}
            sendMessage={sendMessage}
            slashCommands={surface === "arcadia" ? slashCommands : undefined}
            status={chat.status}
            stop={chat.stop}
            submitBinding={surface === "arcadia" ? arcadiaBinding : undefined}
            useMemoriesRef={useMemoriesRef}
            useWebSearchRef={useWebSearchRef}
          />
        </div>
      </div>
    </div>
  );
}
