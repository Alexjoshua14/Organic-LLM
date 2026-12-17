"use client";

import type { RefObject } from "react";
import type { JevTypingPreset, TypingAnswer } from "@/lib/experiments/jev-typing/questions";
import type { DecisionStore } from "../_lib/use-jev-typing-session";

import { useAppliedDecision } from "../_lib/use-jev-typing-session";

import { glass } from "@/components/design-system/primitives";
import { normalizeTypingAnswers } from "@/lib/experiments/jev-typing/questions";
import { cn } from "@/lib/utils";

function placeholderAnswers(preset: JevTypingPreset): TypingAnswer[] {
  return normalizeTypingAnswers(preset, {}).map((answer) => ({
    ...answer,
    options: answer.options.map((option) => ({ ...option, probability: 0 })),
  }));
}

function OptionBars({ answer }: { answer: TypingAnswer }) {
  const options =
    answer.kind === "boolean" ? answer.options.filter((o) => o.key === "true") : answer.options;

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-stack-xs">
      {options.map((option) => {
        const winner = answer.kind === "choice" && option.key === answer.value;

        return (
          <div key={option.key} className="flex items-center gap-inline-sm">
            {answer.kind === "choice" ? (
              <span
                className={cn(
                  "w-14 shrink-0 truncate font-mono text-2xs",
                  winner ? "text-foreground" : "text-muted-foreground"
                )}
              >
                {option.key}
              </span>
            ) : null}
            <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted/60">
              <div
                className={cn(
                  "h-full rounded-full transition-[width] duration-150 ease-out motion-reduce:transition-none",
                  winner || answer.kind === "boolean"
                    ? "bg-foreground/80"
                    : "bg-muted-foreground/50"
                )}
                style={{ width: `${Math.round(option.probability * 100)}%` }}
              />
            </div>
            <span className="w-9 shrink-0 text-right font-mono text-2xs tabular-nums text-muted-foreground">
              {Math.round(option.probability * 100)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Jev's latest applied answers. Re-renders only when a decision lands. The lag readout is how
 * many characters the draft has moved since the text Jev decided on.
 */
export function DecisionPanel({
  store,
  textRef,
  preset,
}: {
  store: DecisionStore;
  textRef: RefObject<string>;
  preset: JevTypingPreset;
}) {
  const decision = useAppliedDecision(store);
  // Before the first decision, the same rows at zero, so the panel never changes height.
  const answers = decision?.answers ?? placeholderAnswers(preset);
  const lagChars = decision ? (textRef.current ?? "").length - decision.text.length : null;

  return (
    <div className={cn(glass({ border: "all" }), "rounded-2xl p-inset-md")}>
      <div className="mb-stack-sm flex items-center justify-between font-mono text-2xs tabular-nums text-muted-foreground">
        <span>#{decision?.seq ?? "—"}</span>
        <span>{lagChars == null ? "" : `Δ ${lagChars > 0 ? "+" : ""}${lagChars} ch`}</span>
      </div>
      <div
        className={cn(
          "flex flex-col gap-stack-md transition-opacity duration-150",
          decision ? "opacity-100" : "opacity-40"
        )}
      >
        {answers.map((answer) => (
          <div key={answer.id} className="flex items-start gap-inline-md">
            <div className="w-20 shrink-0">
              <div className="text-2xs uppercase tracking-wide text-muted-foreground">
                {answer.label}
              </div>
              <div className="font-mono text-sm text-foreground">
                {!decision
                  ? "—"
                  : answer.kind === "boolean"
                    ? answer.value === "true"
                      ? "yes"
                      : "no"
                    : answer.value}
              </div>
            </div>
            <OptionBars answer={answer} />
          </div>
        ))}
      </div>
    </div>
  );
}
