"use client";

import type { UIMessage } from "ai";
import type { ParticleFieldHandle } from "../_components/ParticleField";
import type { CommitFailedMemory, FiledMemory, UndoFiling } from "../_lib/memory-ingest-filed";
import type { MemoryIngestFsmState, ParticleFieldVisualState } from "../_lib/types";
import type { ChatModel } from "@/lib/schemas/chat";
import type { DelphiDisplayInput } from "@/lib/memory-ingest/delphi-caption-budget";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import {
  appendSessionFiled,
  discardLegacyReceipts,
  parseMemoryCommitFailed,
  parseMemoryCommitted,
  removeSessionFiled,
} from "../_lib/memory-ingest-filed";
import {
  initialMemoryIngestFsmState,
  mapChatStatusToIngestEvent,
  mapDataAiActionToIngestEvent,
  memoryIngestReducer,
} from "../_lib/memory-ingest-fsm";
import { RECEIPT_LINGER_MS } from "../_lib/memory-ingest-tuning";

import { announceMemoryChange, subscribeMemoryChange } from "@/components/memory/memory-change";
import { forgetMemory } from "@/lib/chat/forget-memory";
import { classifyTaskTier } from "@/lib/llm/auto-model-router";
import { getChatModel } from "@/lib/llm/helpers";
import { AUTO_CHAT_MODEL } from "@/lib/schemas/chat";
import { getSettings } from "@/lib/user-settings";

export type UseMemoryIngestSessionParams = {
  chatId: string;
  initialMessages: UIMessage[];
  delphiDisplayRef?: React.RefObject<DelphiDisplayInput | null>;
};

export function useMemoryIngestSession({
  chatId,
  initialMessages,
  delphiDisplayRef,
}: UseMemoryIngestSessionParams) {
  const [fsm, dispatch] = useReducer(memoryIngestReducer, initialMemoryIngestFsmState);
  const particleRef = useRef<ParticleFieldHandle>(null);
  const modelRef = useRef<ChatModel>(getChatModel(AUTO_CHAT_MODEL));
  const useWebSearchRef = useRef(false);
  const useMemoriesRef = useRef(true);
  const receiptTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [filed, setFiled] = useState<FiledMemory | null>(null);
  const [sessionFiled, setSessionFiled] = useState<FiledMemory[]>([]);
  const [expandedTs, setExpandedTs] = useState<number | null>(null);
  const [sessionTrayOpen, setSessionTrayOpen] = useState(false);
  const [commitFailed, setCommitFailed] = useState<CommitFailedMemory | null>(null);

  const dismissFiled = useCallback(() => setFiled(null), []);
  const dismissCommitFailed = useCallback(() => setCommitFailed(null), []);

  const latestReceipt = useRef(new Map<string, number>());
  const acceptReceipts = useRef(false);
  const publishing = useRef(false);
  const notifyOtherViews = useCallback(() => {
    publishing.current = true;
    try {
      announceMemoryChange();
    } finally {
      publishing.current = false;
    }
  }, []);

  const invalidateReceipts = useCallback(() => {
    if (publishing.current) return;
    // A late receipt for a revoked turn must not repopulate this tray.
    acceptReceipts.current = false;
    setSessionFiled([]);
    setFiled(null);
    setCommitFailed(null);
    setExpandedTs(null);
    setSessionTrayOpen(false);
    dispatch({ type: "RECEIPT_DONE" });
  }, []);

  useEffect(() => {
    discardLegacyReceipts(chatId);
    latestReceipt.current.clear();
    invalidateReceipts();
    const unsubscribe = subscribeMemoryChange(invalidateReceipts);

    window.addEventListener("pagehide", invalidateReceipts);

    return () => {
      unsubscribe();
      window.removeEventListener("pagehide", invalidateReceipts);
    };
  }, [chatId, invalidateReceipts]);

  const clearReceiptTimer = useCallback(() => {
    if (receiptTimerRef.current) {
      clearTimeout(receiptTimerRef.current);
      receiptTimerRef.current = null;
    }
  }, []);

  const { messages, sendMessage, status, stop, error, clearError } = useChat({
    id: chatId,
    messages: initialMessages,
    resume: true,
    transport: new DefaultChatTransport({
      api: "/api/chat",
      prepareSendMessagesRequest({ messages, id }) {
        const lastMessage = messages[messages.length - 1];

        acceptReceipts.current = useMemoriesRef.current;

        return {
          body: {
            message: lastMessage,
            id,
            model: modelRef.current,
            webSearch: useWebSearchRef.current,
            memory: useMemoriesRef.current,
            messageSearch: true,
            knowledgeSearch: false,
            experience: "Delphi",
            zeroDataRetention: getSettings().zeroDataRetention,
            ...(delphiDisplayRef?.current ? { delphiDisplay: delphiDisplayRef.current } : {}),
          },
        };
      },
    }),
    onData: (data) => {
      const committed = parseMemoryCommitted(data);

      if (committed) {
        if (!acceptReceipts.current) return;
        const latest = latestReceipt.current.get(committed.id) ?? 0;

        if (committed.revision <= latest) return;
        latestReceipt.current.set(committed.id, committed.revision);
        setCommitFailed(null);
        dispatch({ type: "COMMITTED" });
        setFiled(committed);
        setSessionFiled((prev) => appendSessionFiled(prev, committed));
        setExpandedTs(null);
        notifyOtherViews();

        return;
      }

      const failed = parseMemoryCommitFailed(data);

      if (failed) {
        if (!acceptReceipts.current) return;
        setCommitFailed(failed);
        setFiled(null);
        dispatch({ type: "COMMIT_FAILED" });

        return;
      }

      const ev = mapDataAiActionToIngestEvent(data);

      if (ev) dispatch(ev);
    },
    onFinish: () => {
      acceptReceipts.current = false;
      dispatch({ type: "FINISH" });
      clearReceiptTimer();
      receiptTimerRef.current = setTimeout(() => {
        dispatch({ type: "RECEIPT_DONE" });
        receiptTimerRef.current = null;
      }, RECEIPT_LINGER_MS);
    },
    onError: () => {
      acceptReceipts.current = false;
      clearReceiptTimer();
      dispatch({ type: "ERROR" });
    },
  });

  useEffect(() => {
    const ev = mapChatStatusToIngestEvent(status);

    if (ev) dispatch(ev);
  }, [status]);

  useEffect(() => {
    if (fsm.visual === "writing_memory") {
      particleRef.current?.pulseWritingMemory();
    }
  }, [fsm.visual]);

  useEffect(() => () => clearReceiptTimer(), [clearReceiptTimer]);

  const toggleExpanded = useCallback((ts: number) => {
    setExpandedTs((prev) => (prev === ts ? null : ts));
  }, []);

  const forgetFiled = useCallback<UndoFiling>(
    async (id, revision) => {
      const target = sessionFiled.find((row) => row.id === id && row.revision === revision);

      if (!target) return false;
      const result = await forgetMemory(id, revision).catch(() => null);

      if (!result || result.error || result.data !== true) {
        // The write may have reached the server even if its acknowledgement was lost.
        announceMemoryChange();

        return false;
      }
      setSessionFiled((prev) => removeSessionFiled(prev, id, revision));
      setExpandedTs((ts) => (ts === target.ts ? null : ts));
      setFiled((current) => (current?.id === id && current.revision === revision ? null : current));
      notifyOtherViews();

      return true;
    },
    [sessionFiled, notifyOtherViews]
  );

  const sendIngest = useCallback(
    async (text: string) => {
      const tier = classifyTaskTier(text);

      clearReceiptTimer();
      dispatch({ type: "SUBMIT", tier });
      particleRef.current?.pulseReceived();
      await sendMessage({ text });
    },
    [sendMessage, clearReceiptTimer]
  );

  const setDraftListening = useCallback((hasText: boolean) => {
    dispatch({ type: "DRAFT", hasText });
  }, []);

  const debugSetVisual = useCallback((visual: ParticleFieldVisualState, intensity?: number) => {
    dispatch({ type: "DEBUG_SET", visual, intensity });
  }, []);

  const debugPulseWriting = useCallback(() => {
    particleRef.current?.pulseWritingMemory();
  }, []);

  return {
    fsm,
    messages,
    particleRef,
    modelRef,
    useWebSearchRef,
    useMemoriesRef,
    sendIngest,
    setDraftListening,
    status,
    stop,
    error,
    clearError,
    debugSetVisual,
    debugPulseWriting,
    filed,
    dismissFiled,
    sessionFiled,
    expandedTs,
    toggleExpanded,
    sessionTrayOpen,
    setSessionTrayOpen,
    forgetFiled,
    commitFailed,
    dismissCommitFailed,
  } satisfies {
    fsm: MemoryIngestFsmState;
    messages: UIMessage[];
    particleRef: React.RefObject<ParticleFieldHandle | null>;
    modelRef: React.RefObject<ChatModel>;
    useWebSearchRef: React.RefObject<boolean>;
    useMemoriesRef: React.RefObject<boolean>;
    sendIngest: (text: string) => Promise<void>;
    setDraftListening: (hasText: boolean) => void;
    status: typeof status;
    stop: typeof stop;
    error: typeof error;
    clearError: typeof clearError;
    debugSetVisual: (visual: ParticleFieldVisualState, intensity?: number) => void;
    debugPulseWriting: () => void;
    filed: FiledMemory | null;
    dismissFiled: () => void;
    sessionFiled: FiledMemory[];
    expandedTs: number | null;
    toggleExpanded: (ts: number) => void;
    sessionTrayOpen: boolean;
    setSessionTrayOpen: React.Dispatch<React.SetStateAction<boolean>>;
    forgetFiled: UndoFiling;
    commitFailed: CommitFailedMemory | null;
    dismissCommitFailed: () => void;
  };
}
