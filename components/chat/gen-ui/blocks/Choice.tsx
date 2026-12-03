"use client";

import type { FormEvent } from "react";
import type { ChoiceBlock } from "@/lib/schemas/gen-ui/choice";
import type { ChoiceInteraction } from "../choice-context";

import { useId, useState } from "react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "framer-motion";
import { Check } from "lucide-react";

import { choiceMotion } from "./choice-motion";

import { glass } from "@/components/design-system/primitives";
import { validateChoiceSelection } from "@/lib/chat/gen-ui-choice";
import { spacing } from "@/lib/design-tokens/spacing";
import { choiceReplyText } from "@/lib/schemas/gen-ui/choice";
import { cn } from "@/lib/utils";

type OpenChoice = Extract<ChoiceInteraction, { state: "open" }>;

function ChoiceForm({ block, interaction }: { block: ChoiceBlock; interaction: OpenChoice }) {
  const groupId = useId();
  const [selected, setSelected] = useState<number[]>([]);
  const isPresent = useIsPresent();
  const multiple = block.mode === "multiple";
  const disabled = interaction.disabled || !isPresent;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || !validateChoiceSelection(block, selected)) return;

    interaction.submit(selected, choiceReplyText(block, selected));
  }

  return (
    <form
      className={glass({ class: "rounded-2xl p-inset-md sm:p-inset-lg" })}
      onSubmit={submit}
      inert={!isPresent}
    >
      <fieldset
        aria-describedby={`${groupId}-hint`}
        className={cn("min-w-0", spacing.card.section)}
        disabled={disabled}
      >
        <legend className="break-words text-base font-medium text-foreground">
          {block.question}
        </legend>
        <p className="text-sm text-muted-foreground" id={`${groupId}-hint`}>
          {multiple ? "Select one or more options." : "Select one option."}
        </p>
        <div className="grid gap-stack-sm">
          {block.options.map(({ label, detail }, index) => {
            const checked = selected.includes(index);
            const optionId = `${groupId}-${index}`;

            return (
              <label
                className={cn(
                  "organic-focus-scope flex min-h-11 cursor-pointer items-center gap-inline-md rounded-xl border bg-background/30 px-inset-md py-inset-sm text-foreground",
                  checked ? "border-foreground/50" : "border-border/60"
                )}
                key={label}
              >
                <input
                  aria-describedby={detail ? `${optionId}-detail` : undefined}
                  aria-labelledby={`${optionId}-label`}
                  checked={checked}
                  className="organic-focus size-4 shrink-0 accent-foreground"
                  name={groupId}
                  type={multiple ? "checkbox" : "radio"}
                  onChange={() =>
                    setSelected((current) =>
                      !multiple
                        ? [index]
                        : checked
                          ? current.filter((item) => item !== index)
                          : [...current, index]
                    )
                  }
                />
                <span className="min-w-0 break-words text-sm">
                  <span className="block font-medium" id={`${optionId}-label`}>
                    {label}
                  </span>
                  {detail ? (
                    <span className="block text-muted-foreground" id={`${optionId}-detail`}>
                      {detail}
                    </span>
                  ) : null}
                </span>
              </label>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-inline-sm">
          <button
            className="organic-focus min-h-11 rounded-full bg-foreground px-inset-lg text-sm font-medium text-background enabled:cursor-pointer enabled:hover:underline disabled:opacity-50"
            disabled={selected.length === 0}
            type="submit"
          >
            Submit choice
          </button>
          {block.allowOther && interaction.focusComposer ? (
            <button
              className="organic-focus min-h-11 cursor-pointer rounded-full px-inset-md text-sm text-muted-foreground hover:text-foreground hover:underline"
              type="button"
              onClick={interaction.focusComposer}
            >
              Something else
            </button>
          ) : null}
        </div>
      </fieldset>
    </form>
  );
}

export function Choice({
  block,
  interaction,
}: {
  block: ChoiceBlock;
  interaction: ChoiceInteraction;
}) {
  const reduceMotion = useReducedMotion();
  const collapse = reduceMotion ? choiceMotion.instant : choiceMotion.collapse;
  const reveal = reduceMotion ? choiceMotion.instant : choiceMotion.reveal;
  const selected =
    interaction.state === "closed" && validateChoiceSelection(block, interaction.selected)
      ? block.options.filter((_, index) => interaction.selected.includes(index))
      : [];

  return (
    <AnimatePresence initial={false} mode="wait">
      {interaction.state === "open" ? (
        <motion.div
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0, transition: collapse }}
          key="open"
          className="overflow-clip"
        >
          <ChoiceForm block={block} interaction={interaction} />
        </motion.div>
      ) : selected.length > 0 ? (
        <motion.div
          aria-label={`Selected for ${block.question}`}
          animate={{ height: "auto", opacity: 1 }}
          className="flex flex-wrap gap-inline-sm overflow-clip"
          initial={reduceMotion ? false : { height: 0, opacity: 0 }}
          key="resolved"
          role="status"
          transition={reveal}
        >
          {selected.map(({ label }) => (
            <span
              className={glass({
                chip: true,
                class:
                  "inline-flex max-w-full items-center gap-inline-sm rounded-full px-inset-md py-inset-sm text-sm",
              })}
              key={label}
            >
              <Check aria-hidden="true" className="size-4 shrink-0" />
              <span className="min-w-0 break-words">{label}</span>
            </span>
          ))}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
