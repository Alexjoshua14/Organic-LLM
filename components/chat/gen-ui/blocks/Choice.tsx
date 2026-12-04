"use client";

import type { FormEvent, ReactNode } from "react";
import type { ChoiceBlock } from "@/lib/schemas/gen-ui/choice";
import type { ChoiceInteraction } from "../choice-context";

import { Fragment, useId, useState } from "react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "framer-motion";

import { choiceMotion } from "./choice-motion";

import { HomeComposerLumenShell } from "@/components/chat/home-composer-lumen-shell";
import {
  useChatStyleCardLumen,
  useChatStyleCardLumenHostRef,
} from "@/components/chat/use-chat-style-card-lumen";
import { glass, homeComposerGlassSurface } from "@/components/design-system/primitives";
import { Button } from "@/components/third-party/ui/button";
import { validateChoiceSelection } from "@/lib/chat/gen-ui-choice";
import { spacing } from "@/lib/design-tokens/spacing";
import { choiceReplyText, OTHER_CHOICE_LABEL } from "@/lib/schemas/gen-ui/choice";
import { cn } from "@/lib/utils";

type OpenChoice = Extract<ChoiceInteraction, { state: "open" }>;

function ChoiceOptionSurface({
  children,
  selected,
  muted,
}: {
  children: ReactNode;
  selected: boolean;
  muted: boolean;
}) {
  const hostRef = useChatStyleCardLumenHostRef();

  useChatStyleCardLumen(hostRef, selected);

  return (
    <span ref={hostRef} className="chat-style-card-host flex min-w-0">
      <span className="chat-style-card-stage relative flex w-full min-w-0 overflow-visible">
        {selected ? <span aria-hidden className="chat-style-lumen-rim" /> : null}
        <label
          className={cn(
            glass({ opaque: true }),
            "chat-style-card organic-focus-scope relative z-10 flex min-h-11 w-full min-w-0 cursor-pointer items-center gap-inline-md rounded-xl border-border/60 px-inset-md py-inset-sm",
            muted
              ? "text-muted-foreground hover:text-foreground focus-within:text-foreground"
              : "text-foreground"
          )}
        >
          {children}
        </label>
      </span>
    </span>
  );
}

function ChoiceForm({ block, interaction }: { block: ChoiceBlock; interaction: OpenChoice }) {
  const groupId = useId();
  const [selected, setSelected] = useState<number[]>([]);
  const [otherAnswer, setOtherAnswer] = useState("");
  const isPresent = useIsPresent();
  const multiple = block.mode === "multiple";
  const disabled = interaction.disabled || !isPresent;
  const otherIndex = block.options.length;
  const options = block.allowOther
    ? [...block.options, { label: OTHER_CHOICE_LABEL }]
    : block.options;
  const canSubmit =
    !disabled &&
    validateChoiceSelection(block, selected) &&
    (!selected.includes(otherIndex) || otherAnswer.trim().length > 0);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;

    const answer = selected.includes(otherIndex) ? otherAnswer.trim() : undefined;

    interaction.submit({ selected, otherAnswer: answer }, choiceReplyText(block, selected, answer));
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
          {options.map(({ label, detail }, index) => {
            const checked = selected.includes(index);
            const optionId = `${groupId}-${index}`;

            return (
              <div className="grid min-w-0 gap-stack-sm" key={optionId}>
                <ChoiceOptionSurface
                  selected={checked}
                  muted={!multiple && selected.length > 0 && !checked}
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
                </ChoiceOptionSurface>
                {index === otherIndex && checked ? (
                  <div className="px-inset-md">
                    <HomeComposerLumenShell enabled={!disabled}>
                      <div className={homeComposerGlassSurface} data-prompt-input-shell>
                        <input
                          aria-label="Your answer"
                          // The shell indicates focus. outline-hidden retains the forced-colors outline.
                          className="min-h-11 w-full min-w-0 rounded-xl bg-transparent px-inset-md py-inset-sm text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-hidden disabled:opacity-50 sm:text-sm"
                          placeholder="Type your answer"
                          required
                          type="text"
                          value={otherAnswer}
                          onChange={(event) => setOtherAnswer(event.target.value)}
                        />
                      </div>
                    </HomeComposerLumenShell>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
        <HomeComposerLumenShell className="max-w-max" enabled={canSubmit}>
          <Button
            className={cn(
              homeComposerGlassSurface,
              "h-11 px-inset-lg text-foreground motion-reduce:transition-none motion-reduce:hover:scale-100 motion-reduce:active:scale-100",
              canSubmit && "font-semibold"
            )}
            data-prompt-input-shell
            disabled={!canSubmit}
            type="submit"
            variant="glass"
          >
            Submit choice
          </Button>
        </HomeComposerLumenShell>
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
      ? [...interaction.selected].sort((a, b) => a - b)
      : [];
  const question =
    block.question.match(/(?:^|[.!?]\s+)((?:Which|What|Who|Where|When|How)\s+[^?]+\?)$/i)?.[1] ??
    block.question;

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
          animate={{ height: "auto", opacity: 1 }}
          className="overflow-clip text-sm leading-relaxed text-muted-foreground"
          initial={reduceMotion ? false : { height: 0, opacity: 0 }}
          key="resolved"
          role="status"
          transition={reveal}
        >
          {block.summaryPrefix ?? `${question} You chose`}{" "}
          {selected.map((index, position) => (
            <Fragment key={index}>
              {position > 0 && (position === selected.length - 1 ? " and " : ", ")}
              <span
                className={glass({
                  chip: true,
                  class: "box-decoration-clone wrap-anywhere rounded-full px-inset-sm",
                })}
              >
                {block.options[index]?.label ??
                  (interaction.state === "closed" ? interaction.otherAnswer : undefined) ??
                  OTHER_CHOICE_LABEL}
              </span>
            </Fragment>
          ))}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
