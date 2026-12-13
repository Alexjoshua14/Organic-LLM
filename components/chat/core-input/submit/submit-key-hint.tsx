"use client";

import { useSubmitOnEnter } from "@/hooks/use-mobile";
import { useIsApplePlatform } from "@/hooks/use-onboarding";
import {
  ariaKeyShortcuts,
  formatChord,
  formatSubmitBinding,
  type SubmitBinding,
} from "@/lib/core-input/submit-binding";
import { cn } from "@/lib/utils";

/** Props for the send button that name its key: a tooltip and `aria-keyshortcuts`. */
export function useSubmitKeyButtonProps(binding: SubmitBinding | undefined) {
  const apple = useIsApplePlatform();
  const canSubmit = useSubmitOnEnter();

  if (!binding || !canSubmit) return {};

  return {
    title: `Send (${formatSubmitBinding(binding, apple)})`,
    "aria-keyshortcuts": ariaKeyShortcuts(binding),
  };
}

/**
 * The send key, in small text beside the send button, so the way to send is never a guess.
 * While a sequence waits for its second step it names that step, and announces it politely.
 * Hidden on touch-only devices, where the send button is how you send.
 */
export function SubmitKeyHint({
  binding,
  pending,
  className,
}: {
  binding: SubmitBinding;
  pending: boolean;
  className?: string;
}) {
  const apple = useIsApplePlatform();
  const canSubmit = useSubmitOnEnter();

  if (!canSubmit) return null;
  const second = binding.steps[1];
  const waiting = pending && second ? formatChord(second, apple) : null;

  return (
    <>
      <span
        aria-hidden
        className={cn(
          "select-none whitespace-nowrap text-2xs text-muted-foreground",
          waiting && "text-foreground",
          className
        )}
        data-submit-key-hint={waiting ? "waiting" : "idle"}
      >
        {waiting ? `${waiting} to send` : `${formatSubmitBinding(binding, apple)} to send`}
      </span>
      <span aria-live="polite" className="sr-only">
        {waiting ? `Press ${waiting} to send` : ""}
      </span>
    </>
  );
}
