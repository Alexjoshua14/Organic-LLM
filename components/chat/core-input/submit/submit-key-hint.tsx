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

/** Only a pending two-key shortcut needs a visible reminder beside Send. */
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
      {waiting ? (
        <span
          aria-hidden
          className={cn("select-none whitespace-nowrap text-2xs text-foreground", className)}
          data-submit-key-hint="waiting"
        >
          {waiting} to send
        </span>
      ) : null}
      <span aria-live="polite" className="sr-only">
        {waiting ? `Press ${waiting} to send` : ""}
      </span>
    </>
  );
}
