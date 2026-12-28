import { Fragment } from "react";

import { KeyboardShortcutKbd } from "./keyboard-shortcut-kbd";

import { chordTokens, type SubmitStep } from "@/lib/core-input/submit-binding";

/** A send key as keycaps: "Ctrl X then Ctrl S". */
export function SubmitKeycaps({
  steps,
  apple,
}: {
  steps: readonly SubmitStep[];
  apple: boolean;
}) {
  return (
    <span className="inline-flex flex-wrap items-center gap-inline-xs">
      {steps.map((step, index) => (
        <Fragment key={index}>
          {index > 0 ? <span className="text-xs text-muted-foreground">then</span> : null}
          {chordTokens(step, apple).map((token) => (
            <KeyboardShortcutKbd key={token}>{token}</KeyboardShortcutKbd>
          ))}
        </Fragment>
      ))}
    </span>
  );
}
