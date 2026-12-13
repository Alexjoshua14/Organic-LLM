"use client";

import type { ComponentProps } from "react";
import type { ChatModel } from "@/lib/schemas/chat";
import type { ChatEffortLevel } from "@/lib/schemas/chat-effort";

import { memo, useCallback, useRef } from "react";

import { LAB_COMPOSER_PREF_KEYS } from "@/app/sandbox/prototypes/core-input/_lib/lab-state";
import { useSimulatedChat } from "@/app/sandbox/prototypes/core-input/_lib/use-simulated-chat";
import { CoreInput } from "@/components/chat/core-input";
import { DEFAULT_COMPOSER_EFFORT, DEFAULT_COMPOSER_MODEL } from "@/lib/chat/composer-tool-defaults";

type CoreInputProps = ComponentProps<typeof CoreInput>;

/**
 * The shipped CoreInput, isolated behind `memo` with one stable prop, so dashboard ticks never
 * reach it. Submit runs the CoreInput lab's simulated round trip; nothing is sent to a model.
 */
export const ComposerStage = memo(function ComposerStage({
  onTextChange,
  onSend,
}: {
  onTextChange: (text: string) => void;
  /** Called with the sent text before the simulated round trip starts. Keep it stable. */
  onSend?: (text: string) => void;
}) {
  const chat = useSimulatedChat({ outcome: "complete" });
  const { sendMessage } = chat;
  const send = useCallback(
    (message?: { text?: string; files?: unknown[] }) => {
      onSend?.(message?.text ?? "");

      return sendMessage(message);
    },
    [onSend, sendMessage]
  );
  const modelRef = useRef<ChatModel>(DEFAULT_COMPOSER_MODEL);
  const effortRef = useRef<ChatEffortLevel>(DEFAULT_COMPOSER_EFFORT);
  const useWebSearchRef = useRef(false);
  const useMemoriesRef = useRef(true);

  return (
    <CoreInput
      clearError={chat.clearError}
      defaultEffort={DEFAULT_COMPOSER_EFFORT}
      defaultModel={DEFAULT_COMPOSER_MODEL}
      effortLocalStorageKey={LAB_COMPOSER_PREF_KEYS.effort}
      effortRef={effortRef}
      error={chat.error}
      memoryLocalStorageKey={LAB_COMPOSER_PREF_KEYS.memories}
      modelLocalStorageKey={LAB_COMPOSER_PREF_KEYS.model}
      modelRef={modelRef}
      sendMessage={send as CoreInputProps["sendMessage"]}
      status={chat.status}
      stop={chat.stop}
      useMemoriesRef={useMemoriesRef}
      useWebSearchRef={useWebSearchRef}
      onComposerTextChange={onTextChange}
    />
  );
});
