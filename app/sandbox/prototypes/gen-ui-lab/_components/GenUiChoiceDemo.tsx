"use client";

import type { ChoiceInteraction } from "@/components/chat/gen-ui/choice-context";
import type { ChoiceSelection } from "@/lib/chat/gen-ui-choice";
import type { ChoiceBlock } from "@/lib/schemas/gen-ui/choice";

import { useState } from "react";

import { GenUIRenderer } from "@/components/chat/gen-ui/GenUIRenderer";
import { FIXTURE_CHOICE_MULTIPLE } from "@/lib/schemas/gen-ui/fixtures";

const CHOICE_STATES = [
  { label: "Open single", multiple: false },
  { label: "Open multiple", multiple: true },
  { label: "Submitted single", multiple: false, selected: [0] },
  { label: "Submitted multiple", multiple: true, selected: [0, 1] },
  { label: "Collapsed", multiple: false, selected: [] },
] as const;

export function GenUiChoiceCondensedDemo({ block }: { block: ChoiceBlock }) {
  return <GenUIRenderer choice={{ state: "closed", selected: [0] }} data={block} />;
}

export function GenUiChoiceDemo({ block }: { block: ChoiceBlock }) {
  const [state, setState] = useState<(typeof CHOICE_STATES)[number]>(CHOICE_STATES[0]);
  const [submission, setSubmission] = useState<ChoiceSelection>();
  const singleBlock = { ...block, mode: "single" as const };
  const multipleBlock = block.mode === "multiple" ? block : FIXTURE_CHOICE_MULTIPLE;
  const selection = submission ?? ("selected" in state ? { selected: state.selected } : undefined);
  const interaction: ChoiceInteraction = selection
    ? { state: "closed", ...selection }
    : {
        state: "open",
        submit: setSubmission,
      };

  return (
    <div className="grid w-full gap-stack-lg">
      <fieldset className="flex flex-wrap gap-inline-sm">
        <legend className="sr-only">Choice preview</legend>
        {CHOICE_STATES.map((option) => (
          <label
            className="organic-focus-scope flex min-h-11 cursor-pointer items-center gap-inline-sm rounded-full border border-border/60 px-inset-md text-sm"
            key={option.label}
          >
            <input
              checked={state === option}
              className="organic-focus size-4 accent-foreground"
              name="choice-preview"
              type="radio"
              onChange={() => {
                setState(option);
                setSubmission(undefined);
              }}
            />
            {option.label}
          </label>
        ))}
      </fieldset>
      <GenUIRenderer
        key={state.label}
        choice={interaction}
        data={state.multiple ? multipleBlock : singleBlock}
      />
    </div>
  );
}
