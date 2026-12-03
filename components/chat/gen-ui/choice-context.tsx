"use client";

import type { UIMessage } from "ai";
import type { ReactNode } from "react";
import type { ChoiceReply, ChoiceSource } from "@/lib/chat/gen-ui-choice";

import { createContext, useContext, useMemo } from "react";

import { choiceSourceKey, readChoiceThread } from "@/lib/chat/gen-ui-choice";

type ChoiceActions = {
  submit: (reply: ChoiceReply, text: string) => void;
  focusComposer: () => void;
};

const ChoiceContext = createContext<{
  thread: ReturnType<typeof readChoiceThread>;
  actions: ChoiceActions;
  disabled: boolean;
} | null>(null);

export function ChoiceProvider({
  messages,
  actions,
  disabled,
  children,
}: {
  messages: readonly UIMessage[];
  actions: ChoiceActions;
  disabled: boolean;
  children: ReactNode;
}) {
  const thread = useMemo(() => readChoiceThread(messages), [messages]);
  const context = useMemo(() => ({ thread, actions, disabled }), [thread, actions, disabled]);

  return <ChoiceContext.Provider value={context}>{children}</ChoiceContext.Provider>;
}

export type ChoiceInteraction =
  | {
      state: "open";
      disabled?: boolean;
      submit: (selected: number[], text: string) => void;
      focusComposer?: () => void;
    }
  | { state: "closed"; selected: readonly number[] };

export function useChoiceInteraction(source?: ChoiceSource): ChoiceInteraction | undefined {
  const context = useContext(ChoiceContext);

  if (!context || !source) return undefined;

  const { thread, actions, disabled } = context;
  const key = choiceSourceKey(source);
  const selected = thread.replies.get(key);

  if (selected || thread.activeChoiceKey !== key) {
    return { state: "closed", selected: selected ?? [] };
  }

  return {
    state: "open",
    disabled,
    submit: (selection, text) => actions.submit({ ...source, selected: selection }, text),
    focusComposer: actions.focusComposer,
  };
}
