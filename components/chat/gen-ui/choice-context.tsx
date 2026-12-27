"use client";

import type { UIMessage } from "ai";
import type { ReactNode } from "react";
import type { ChoiceReply, ChoiceSelection, ChoiceSource } from "@/lib/chat/gen-ui-choice";

import { createContext, useContext, useMemo, useRef } from "react";

import { choiceSourceKey, readChoiceThread } from "@/lib/chat/gen-ui-choice";

type ChoiceActions = {
  submit: (reply: ChoiceReply, text: string) => void;
};

type ChoiceThread = ReturnType<typeof readChoiceThread>;

const ChoiceContext = createContext<{
  thread: ChoiceThread;
  actions: ChoiceActions;
  disabled: boolean;
} | null>(null);

function sameSelection(a: ChoiceSelection, b: ChoiceSelection | undefined): boolean {
  return (
    b !== undefined &&
    a.otherAnswer === b.otherAnswer &&
    a.selected.length === b.selected.length &&
    a.selected.every((index, i) => index === b.selected[i])
  );
}

/** Everything a choice card reads from the thread: nothing else is derived from the messages. */
function sameChoiceThread(a: ChoiceThread, b: ChoiceThread): boolean {
  return (
    a.activeChoiceKey === b.activeChoiceKey &&
    a.replies.size === b.replies.size &&
    [...a.replies].every(([key, selection]) => sameSelection(selection, b.replies.get(key))) &&
    a.receiptMessageIds.size === b.receiptMessageIds.size &&
    [...a.receiptMessageIds].every((id) => b.receiptMessageIds.has(id))
  );
}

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
  const previousThread = useRef<ChoiceThread | null>(null);
  // Streaming hands over a new messages array every chunk. Keep the previous thread while its
  // content is unchanged so choice cards in older messages do not re-render with each chunk.
  const thread = useMemo(() => {
    const next = readChoiceThread(messages);
    const previous = previousThread.current;
    const stable = previous && sameChoiceThread(previous, next) ? previous : next;

    previousThread.current = stable;

    return stable;
  }, [messages]);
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
