"use client";

import type { UIMessage } from "ai";
import type { ReactNode } from "react";
import type { ChoiceReply, ChoiceSelection, ChoiceSource } from "@/lib/chat/gen-ui-choice";

import { createContext, useContext, useMemo } from "react";

import { choiceSourceKey, readChoiceThread } from "@/lib/chat/gen-ui-choice";

type ChoiceActions = {
  submit: (reply: ChoiceReply, text: string) => void;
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

const EMPTY_RECEIPT_IDS: ReadonlySet<string> = new Set();

export function useChoiceReceiptMessageIds(): ReadonlySet<string> {
  return useContext(ChoiceContext)?.thread.receiptMessageIds ?? EMPTY_RECEIPT_IDS;
}

export type ChoiceInteraction =
  | {
      state: "open";
      disabled?: boolean;
      submit: (selection: ChoiceSelection, text: string) => void;
    }
  | ({ state: "closed" } & ChoiceSelection);

export function useChoiceInteraction(source?: ChoiceSource): ChoiceInteraction | undefined {
  const context = useContext(ChoiceContext);

  if (!context || !source) return undefined;

  const { thread, actions, disabled } = context;
  const key = choiceSourceKey(source);
  const selection = thread.replies.get(key);

  if (selection || thread.activeChoiceKey !== key) {
    return {
      state: "closed",
      selected: selection?.selected ?? [],
      otherAnswer: selection?.otherAnswer,
    };
  }

  return {
    state: "open",
    disabled,
    submit: ({ selected }, text) => actions.submit({ ...source, selected: [...selected] }, text),
  };
}
