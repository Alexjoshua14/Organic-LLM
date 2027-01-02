"use client";

import type { CSSProperties } from "react";
import type { CoreInputInitialSettings } from "@/lib/core-input/settings-cookie";
import type { ExaSearchResultSource } from "@/lib/exa/types";
import type { StrataPageAssistantSession } from "@/lib/strata/assistant-session";
import type { ChatExperience } from "@/lib/chat/chat-experience";
import type { ChatSnapshot } from "@/lib/chat/thread-message-page";
import type { ContextBudgetEstimate } from "@/lib/chat/context-budget";
import type { DiagramNodeLink } from "@/lib/mermaid/types";
import type { ChoiceReply } from "@/lib/chat/gen-ui-choice";
import type { DissectionPhase } from "./dissection/message-dissection-layer";

import { UIMessage, useChat } from "@ai-sdk/react";
import {
  DefaultChatTransport,
  type ChatTransport,
  type HttpChatTransportInitOptions,
  lastAssistantMessageIsCompleteWithToolCalls,
} from "ai";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrainCircuit } from "lucide-react";
import { AnimatePresence, useReducedMotion } from "framer-motion";
import { toast } from "sonner";
import dynamic from "next/dynamic";

import { Conversation, ConversationScrollButton } from "../third-party/ai-elements/conversation";

import { ChoiceProvider } from "./gen-ui/choice-context";
import { ChatThread, MEMORY_PANEL_RESERVE_PADDING } from "./chat-thread";
import { CoreInput } from "./core-input";
import { UsageLimitStrip } from "./usage-limit-strip";
import { threadLayout } from "./thread-layout";
import { CoreInputShell } from "./core-input/core-input-shell";
import { ChatThreadStyleOverlay } from "./chat-thread-style-overlay";
import { GenUIChatActionsContext } from "./gen-ui/chat-actions";
import { MessageDissectionProvider } from "./dissection/dissection-context";

import { CHAT_PAGE_LOADING_EXIT_S } from "@/lib/chat/chat-page-loading-timing";
import { readChoiceThread } from "@/lib/chat/gen-ui-choice";
import { resolveChatRuntimeExperience } from "@/lib/chat/chat-experience";
import { useHydrated } from "@/hooks/use-hydrated";
import { parseSpendLimitNotice } from "@/lib/chat/spend-limit-client";
import { useSpendLimitStrip } from "@/hooks/use-spend-limit-strip";
import {
  usePersonaScope,
  usePersonaSessionOptional,
} from "@/components/personas/persona-session-provider";
import { blobFromUrl } from "@/lib/personas/domains/acrylic/painting-image";
import { chatPersonaScope, PersonaReceiptSchema } from "@/lib/personas/unified/session";
import { MemoryEphemeralCards } from "@/components/memory/memory-ephemeral-cards";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/third-party/ui/sheet";
import { isClientPIIRedactionEnabled, redactUIMessages } from "@/lib/pii/redact";
import { getSettings } from "@/lib/user-settings";
import {
  contextEffortForRequest,
  DEFAULT_CONTEXT_EFFORT,
  type ContextEffortLevel,
} from "@/lib/memory/context-effort";
import { coreInputScopes } from "@/lib/core-input/scopes";
import { useArcadiaCompact } from "@/hooks/use-arcadia-compact";
import { useBtwSession } from "@/hooks/use-btw-session";
import { useSideTicket } from "@/hooks/use-side-ticket";
import { useThreadTuningSession } from "@/hooks/use-thread-tuning-session";
import { useThreadTuningSettings } from "@/hooks/use-thread-tuning-settings";
import { useSubmitBinding } from "@/hooks/use-submit-binding";
import { coreInputSnapshots } from "@/lib/core-input/snapshot-store";
import { threadTuningTokens } from "@/lib/thread-tuning/client-store";
import { threadTuningMotionVars } from "@/lib/thread-tuning/motion";
import { prefetchDissectionTitle } from "@/hooks/use-dissection-title";
import { DISSECTION_CHAT_FADE_MS } from "@/lib/dissection/motion";
import { INHERIT_COMPOSER_HEIGHT, publishComposerHeight } from "@/lib/dom/composer-clearance";
import { createLogger } from "@/lib/logger";
import { usePerfChatReady } from "@/hooks/use-perf-chat-ready";
import { useChatVoiceSurface } from "@/hooks/use-chat-voice-surface";
import { nudgeSidebarActivity } from "@/hooks/use-sidebar-activity";
import { useVoiceScreenContext } from "@/hooks/use-voice-screen-context";
import { useSharedChatContext } from "@/lib/context/chat-context";
import { ChatModel } from "@/lib/schemas/chat";
import { ChatEffortLevel } from "@/lib/schemas/chat-effort";
import {
  DEFAULT_COMPOSER_EFFORT,
  DEFAULT_COMPOSER_MEMORIES,
  DEFAULT_COMPOSER_MODEL,
  DEFAULT_COMPOSER_WEB_SEARCH,
} from "@/lib/chat/composer-tool-defaults";
import {
  getLatestContextBudgetFromMessages,
  withLastTurnSnapshot,
} from "@/lib/chat/context-budget";
import { getStrataAssistantPersona } from "@/lib/personas/strata-assistant";
import { ChatAIActionEnum } from "@/types/ai";
import { getChatErrorMessage } from "@/lib/chat/error-messages";
import {
  STREAM_INTERRUPTED,
  STREAM_STATE_HEADER,
  visibleTurnNotice,
  type ChatTurnNotice,
} from "@/lib/chat/turn-notice";
import { getChatStyle } from "@/lib/chat/chat-style-store";
import { browserTimeZone } from "@/lib/chat/browser-time-zone";
import { applyKanbanCommand } from "@/lib/kanban/store";
import { safeParseKanbanCommand } from "@/lib/schemas/kanban";
import { applyMiseCommand } from "@/lib/mise/store";
import { safeParseMiseCommand } from "@/lib/schemas/mise";
import { DiagramNodeLinksProvider } from "@/lib/mermaid/diagram-node-links-context";
import {
  DiagramTakeoverProvider,
  useDiagramTakeover,
} from "@/lib/mermaid/diagram-takeover-context";
import { isEditableEventTarget } from "@/lib/dom/is-editable-event-target";
import { useThreadHistory } from "@/hooks/use-thread-history";
import { useBackgroundThreadMessages } from "@/hooks/use-background-thread-messages";
import { useMorphFlip } from "@/hooks/use-morph-flip";
import { COMPOSER_SHIFT_MIN_PX, COMPOSER_SHIFT_SPRING } from "@/lib/chat/composer-shift-spring";
import {
  useMultitaskComposerSlot,
  useMultitaskConversationHidden,
} from "@/app/sandbox/arcadia/_components/multitask-composer-slot";
import { useArcadiaMultitaskOptional } from "@/app/sandbox/arcadia/_components/multitask-context";
import { onboardingActions } from "@/lib/onboarding/onboarding-actions";

import "./composer-clearance.css";

/** Optional overlays — loaded when opened so the first chat paint stays lean. */
const ArcadiaChatSettingsDialog = dynamic(() =>
  import("./arcadia-chat-settings-dialog").then((m) => m.ArcadiaChatSettingsDialog)
);
const ChatStylePicker = dynamic(() => import("./chat-style-picker").then((m) => m.ChatStylePicker));
const BtwPanel = dynamic(() => import("./btw/btw-panel").then((m) => m.BtwPanel));
const SideTicket = dynamic(() => import("./btw/side-ticket").then((m) => m.SideTicket));
const ThreadTuningPanel = dynamic(() =>
  import("./thread-tuning/thread-tuning-panel").then((m) => m.ThreadTuningPanel)
);
const loadMessageDissectionLayer = () =>
  import("./dissection/message-dissection-layer").then((m) => m.MessageDissectionLayer);
const MessageDissectionLayer = dynamic(loadMessageDissectionLayer);
const PersonaStarters = dynamic(() =>
  import("@/components/personas/persona-starters").then((m) => m.PersonaStarters)
);
const LazyDiagramTakeoverShell = dynamic(() =>
  import("@/components/mermaid/diagram-takeover-shell").then((m) => m.DiagramTakeoverShell)
);
const MemoryLens = dynamic(() =>
  import("@/components/memory/memory-lens").then((m) => m.MemoryLens)
);

function DiagramTakeoverShell() {
  const { takeover } = useDiagramTakeover();

  return takeover ? <LazyDiagramTakeoverShell /> : null;
}

const logger = createLogger("components/chat/chat");

function createChatTransport({
  onRefusedSend,
  onResumeCheck,
  ...init
}: HttpChatTransportInitOptions<UIMessage> & {
  onRefusedSend: (threadId: string, messageId: string) => void;
  onResumeCheck: (threadId: string) => (notice?: ChatTurnNotice) => void;
}): ChatTransport<UIMessage> {
  const transport = new DefaultChatTransport<UIMessage>(init);

  return {
    async sendMessages(options) {
      try {
        return await transport.sendMessages(options);
      } catch (error) {
        // The SDK appends user messages optimistically. Only a refusal at the
        // HTTP gate can undo that local append before a draft is retried.
        const last = options.messages.at(-1);

        if (
          options.trigger === "submit-message" &&
          last?.role === "user" &&
          parseSpendLimitNotice(error)?.safeToResume === true
        ) {
          onRefusedSend(options.chatId, last.id);
        }
        throw error;
      }
    },
    reconnectToStream: async (options) => {
      const finishCheck = onResumeCheck(options.chatId);
      let notice: ChatTurnNotice | undefined;
      const reconnect = new DefaultChatTransport<UIMessage>({
        ...init,
        fetch: (async (...args: Parameters<typeof fetch>) => {
          const response = await fetch(...args);

          // Endpoints without a resume route have nothing to reconnect to.
          if (response.status === 404) return new Response(null, { status: 204 });
          if (response.headers.get(STREAM_STATE_HEADER) === STREAM_INTERRUPTED)
            notice = "interrupted";

          return response;
        }) as typeof fetch,
      });

      try {
        return await reconnect.reconnectToStream(options);
      } catch (error) {
        if (options.abortSignal?.aborted) throw error;
        // A failed check is not a failed turn. Reporting it as one left the thread on
        // "Thinking..." with a dead composer, because useChat never finishes a resume it
        // could not start.
        notice = "unreachable";
        logger.warn("chat", "Could not check for a reply in progress");

        return null;
      } finally {
        finishCheck(notice);
      }
    },
  };
}

export type ChatProps = {
  /** Optional adapter for surfaces with client-executed tools and event-driven turns. */
  clientTools?: Record<string, (input: unknown) => unknown>;
  onRegisterSend?: (send: ((text: string) => Promise<void>) | null) => void;
  onStatusChange?: (status: "submitted" | "streaming" | "ready" | "error") => void;
  initialComposerSettings?: CoreInputInitialSettings | null;
  chatData: ChatSnapshot | null;
  initialMessage?: string;
  /** Prefills the composer without sending (e.g. homepage semantic route). */
  initialDraft?: string;
  persona?: "prometheus" | "spark" | "aion" | "remy" | "strata";
  endpoint?: string;
  experience?: string;
  /** When using the Strata page assistant, the server loads this page for grounding. */
  strataPageId?: string;
  /** Strata page: tool + persona controls from Source tab session. */
  assistantSession?: StrataPageAssistantSession | null;
};

export const Chat: React.FC<ChatProps> = ({
  chatData,
  initialComposerSettings,
  endpoint,
  persona,
  initialMessage,
  initialDraft,
  experience: requestedExperience,
  strataPageId,
  assistantSession,
  clientTools,
  onRegisterSend,
  onStatusChange,
}) => {
  const experience = resolveChatRuntimeExperience(requestedExperience);
  /** Main chat and Arcadia share the route loading frame and Guide. */
  const threadSurface =
    requestedExperience === "arcadia"
      ? "arcadia"
      : requestedExperience === undefined && persona === undefined
        ? "chat"
        : null;
  const { refreshSidebarChats } = useSharedChatContext();
  /**
   * The unified persona rides along on the main chat and Arcadia (no `persona` prop); the
   * single-purpose personas (Remy, Strata, Aion…) keep their own voice.
   */
  const personaHost = !persona;
  const unifiedPersona = usePersonaSessionOptional();
  const unifiedPersonaRef = useRef(unifiedPersona);

  unifiedPersonaRef.current = unifiedPersona;
  const personaActive = personaHost && Boolean(unifiedPersona?.session);
  const arcadiaMultitask = useArcadiaMultitaskOptional();
  const multitaskSendTargetRef = useRef(
    arcadiaMultitask?.multitaskViewEnabled ? arcadiaMultitask.sendTarget : null
  );
  const applyInboundDispatchRef = useRef(arcadiaMultitask?.applyInboundDispatch);
  const applyAwarenessEventRef = useRef(arcadiaMultitask?.applyAwarenessEvent);
  const confineInMultitaskDashboard = arcadiaMultitask?.layoutMode === "dashboard";
  // Condensed multiagent row sits above CoreInput; CoreInput itself keeps its place.
  const composerSlot = useMultitaskComposerSlot();
  const conversationHidden = useMultitaskConversationHidden();
  const overlayComposer = requestedExperience === "arcadia" && !conversationHidden;
  const composerAnchorRef = useRef<HTMLDivElement | null>(null);
  // Make room at the end of the transcript as the dock grows with the draft and accessory rows.
  const observeComposerDock = useCallback((dock: HTMLDivElement | null) => {
    const chat = dock?.parentElement;

    if (!dock || !chat) return;

    const updateClearance = () => {
      publishComposerHeight(chat, dock.offsetHeight);
    };
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateClearance);

    // The observer supplies the initial size before paint, after the editor has mounted.
    if (observer) observer.observe(dock);
    else updateClearance();

    return () => {
      observer?.disconnect();
      publishComposerHeight(chat, null);
    };
  }, []);
  const reduceMotion = useReducedMotion();

  // Multitask dashboard uses live sendMessage → /api/chat (same as Arcadia idle chat).
  // Do not enable CoreInput queueSendMode here: enqueue never appends/streams into the
  // thread UI, so orchestrator turns look like a no-op. Subagent targeting still rides on
  // multitaskSendTarget in the request body.

  multitaskSendTargetRef.current = arcadiaMultitask?.multitaskViewEnabled
    ? arcadiaMultitask.sendTarget
    : null;
  applyInboundDispatchRef.current = arcadiaMultitask?.applyInboundDispatch;
  applyAwarenessEventRef.current = arcadiaMultitask?.applyAwarenessEvent;

  const selectedModelRef = useRef<ChatModel>(DEFAULT_COMPOSER_MODEL);
  const selectedEffortRef = useRef<ChatEffortLevel>(DEFAULT_COMPOSER_EFFORT);
  const useWebSearchRef = useRef<boolean>(DEFAULT_COMPOSER_WEB_SEARCH);
  const useMemoriesRef = useRef<boolean>(DEFAULT_COMPOSER_MEMORIES);
  const useSpeechFriendlyRef = useRef<boolean>(false);
  const contextEffortRef = useRef<ContextEffortLevel>(DEFAULT_CONTEXT_EFFORT);
  const assistantSessionRef = useRef<StrataPageAssistantSession | null | undefined>(
    assistantSession
  );

  // Per-thread CoreInput settings. Strata's assistant drives its own model, so it stays on
  // the legacy global prefs.
  const threadId = chatData?.thread.id;
  const coreInputArea = requestedExperience ?? persona ?? "chat";
  const scopesEnabled = Boolean(threadId) && experience !== "strata_page" && persona !== "strata";
  const threadScope = useMemo(
    () => (scopesEnabled && threadId ? coreInputScopes.thread(coreInputArea, threadId) : undefined),
    [scopesEnabled, threadId, coreInputArea]
  );
  const btwScope = useMemo(
    () => (threadId ? coreInputScopes.btw(coreInputArea, threadId) : undefined),
    [threadId, coreInputArea]
  );
  const btw = useBtwSession({
    threadId: threadId ?? "",
    modelRef: selectedModelRef,
    effortRef: selectedEffortRef,
    ephemeralScopeKey: btwScope?.key,
  });
  // An Ergon ticket a side question brought up. It outlives the side thread.
  const chatRootRef = useRef<HTMLDivElement | null>(null);
  const sideTicket = useSideTicket({
    messages: btw.messages,
    threadId: threadId ?? "",
    chatRootRef,
  });
  // With the conversation hidden the chat is only its composer, too short for a panel.
  const ticketFitsBeside = sideTicket.beside && !conversationHidden;
  const ticketBeside = sideTicket.isOpen && ticketFitsBeside;
  // Thread tuning (experimental, Arcadia): intent and persona panels that own the composer
  // the way /btw does. Only one side panel is open at a time.
  const threadTuningFlag = useThreadTuningSettings(
    initialComposerSettings?.experimentalThreadTuning
  );
  // The surface as requested: Aion resolves to Arcadia at runtime but doesn't offer tuning.
  const threadTuningEnabled =
    threadTuningFlag && requestedExperience === "arcadia" && Boolean(threadId);
  const tuning = useThreadTuningSession({ threadId, enabled: threadTuningEnabled });
  // Arcadia's send key (Settings → Chats; Shift+Enter by default). Aion keeps Enter.
  const arcadiaSubmitBinding = useSubmitBinding();

  useMorphFlip(
    composerAnchorRef,
    [
      arcadiaMultitask?.layoutMode ?? "none",
      arcadiaMultitask?.chatOpen ?? true,
      arcadiaMultitask?.shellOpen ?? false,
      composerSlot ? "slot" : "no-slot",
      btw.isOpen ? "btw" : tuning.isOpen ? "tuning" : "main",
      ticketBeside ? "ticket" : "no-ticket",
    ].join(":"),
    {
      spring: COMPOSER_SHIFT_SPRING,
      minShiftPx: COMPOSER_SHIFT_MIN_PX,
      disabled: Boolean(reduceMotion),
    }
  );

  assistantSessionRef.current = assistantSession;
  const usePersistedSchemas = useRef<boolean>(persona === "aion" || persona === "strata");
  const initialMessageSent = useRef<boolean>(false);
  const composerInjectSeq = useRef(0);

  const [composerInject, setComposerInject] = useState<{
    id: number;
    text: string;
    onlyIfEmpty?: boolean;
  } | null>(null);
  const [aiAction, setAiAction] = useState<
    | {
        action: ChatAIActionEnum;
        message?: string;
        sources?: ExaSearchResultSource[];
      }
    | undefined
  >(undefined);
  const [mem0Retrieved, setMem0Retrieved] = useState<{ memory: string }[]>([]);
  const [mem0Added, setMem0Added] = useState<{ memory: string }[]>([]);
  const errorRef = useRef<Error | undefined>(undefined);
  const spendLimitApiRef = useRef<{
    refuseFromError: (error: unknown) => unknown;
    captureSend: (message: unknown) => void;
  } | null>(null);
  /** Stored when onError runs; useChat may not expose error/status for pre-stream failures (e.g. 429). */
  const [chatError, setChatError] = useState<unknown>(undefined);
  const hydrated = useHydrated();
  // Hydration matches the server; navigation reads current browser preferences.
  const [experimentalArcadiaMarkdownPreview, setExperimentalArcadiaMarkdownPreview] = useState(
    () =>
      hydrated
        ? getSettings().experimentalArcadiaMarkdownPreview
        : (initialComposerSettings?.experimentalArcadiaMarkdownPreview ?? false)
  );
  const [classicArcadiaComposer, setClassicArcadiaComposer] = useState(() =>
    hydrated
      ? getSettings().classicArcadiaComposer
      : (initialComposerSettings?.classicArcadiaComposer ??
        arcadiaMultitask?.initialClassicComposer ??
        false)
  );
  const compactComposer = experience === "arcadia" && !classicArcadiaComposer;
  const prerender = threadSurface !== null && !hydrated;
  const [arcadiaStarterKey, setArcadiaStarterKey] = useState<string | null>(
    () => chatData?.thread.arcadia_starter_key ?? null
  );
  const [streamBudgetThreadId, setStreamBudgetThreadId] = useState(chatData?.thread.id ?? "");
  const [streamContextBudget, setStreamContextBudget] = useState<ContextBudgetEstimate | null>(() =>
    getLatestContextBudgetFromMessages(chatData?.messages ?? [])
  );
  const [contextBudgetRefreshKey, setContextBudgetRefreshKey] = useState(0);
  // Mount on first use and keep the dialog mounted through its closing transition.
  const [arcadiaSettingsOpen, setArcadiaSettingsOpen] = useState<boolean>();
  const wasStreamingRef = useRef(false);
  const diagramNodeLinksRef = useRef<DiagramNodeLink[]>([]);
  const [resumeCheck, setResumeCheck] = useState({
    threadId: chatData?.thread.id ?? "",
    pending: true,
  });
  const pendingSendRef = useRef<{ threadId: string } | null>(null);
  const [turnNotice, setTurnNotice] = useState<{
    threadId: string;
    notice: ChatTurnNotice;
  } | null>(null);

  useEffect(() => {
    const sync = () => {
      setExperimentalArcadiaMarkdownPreview(getSettings().experimentalArcadiaMarkdownPreview);
      setClassicArcadiaComposer(getSettings().classicArcadiaComposer);
    };

    sync();
    window.addEventListener("organic-llm-settings", sync);

    return () => window.removeEventListener("organic-llm-settings", sync);
  }, []);

  useEffect(() => {
    if (experience !== "strata_page" || !assistantSession) return;
    selectedModelRef.current = getStrataAssistantPersona(
      assistantSession.personaId
    ).getDefaultModel();
  }, [assistantSession, experience]);

  const { messages, sendMessage, id, status, setMessages, addToolOutput, error, clearError, stop } =
    useChat({
      id: chatData?.thread.id ?? "",
      messages: chatData?.messages ?? [],
      // Navigation can reuse stale thread metadata; the resume endpoint checks current state.
      resume: true,
      onToolCall: clientTools
        ? async ({ toolCall }) => {
            const execute = clientTools[toolCall.toolName];

            if (!execute) return;
            try {
              addToolOutput({
                tool: toolCall.toolName,
                toolCallId: toolCall.toolCallId,
                output: await execute(toolCall.input),
              });
            } catch {
              addToolOutput({
                tool: toolCall.toolName,
                toolCallId: toolCall.toolCallId,
                state: "output-error",
                errorText: "Could not update the surface. Please try again.",
              });
            }
          }
        : undefined,
      ...(clientTools
        ? {
            sendAutomaticallyWhen: (state) => {
              const lastMessage = state.messages.at(-1);

              return (
                (!lastMessage || !readChoiceThread([lastMessage]).activeChoiceKey) &&
                lastAssistantMessageIsCompleteWithToolCalls(state)
              );
            },
          }
        : {}),
      transport: createChatTransport({
        onRefusedSend(requestThread, messageId) {
          if (sendStateRef.current.id !== requestThread) return;
          setMessages((previous) =>
            previous.at(-1)?.id === messageId ? previous.slice(0, -1) : previous
          );
        },
        api:
          requestedExperience === "aion"
            ? "/api/chat"
            : persona === "aion"
              ? "/api/ai/aion"
              : persona === "remy"
                ? "/api/ai/remy"
                : persona === "strata"
                  ? "/api/chat"
                  : (endpoint ?? (persona ? `/api/chat/${persona}` : "/api/chat")),
        prepareSendMessagesRequest({ messages, id }) {
          const lastMessage = messages[messages.length - 1];
          const message = isClientPIIRedactionEnabled()
            ? redactUIMessages([lastMessage])[0]
            : lastMessage;
          const sess = assistantSessionRef.current;
          const strataPageTools =
            experience === "strata_page" && sess
              ? {
                  webSearch: sess.tools.toolWebSearch,
                  memory: sess.tools.toolMemory,
                  messageSearch: sess.tools.toolMessageSearch,
                  knowledgeSearch: sess.tools.toolKnowledgeSearch,
                  strataAssistantPersona: sess.personaId,
                }
              : {
                  webSearch: useWebSearchRef.current,
                  memory: useMemoriesRef.current,
                  messageSearch: true as const,
                  knowledgeSearch: false as const,
                };

          const settings = getSettings();
          const contextEffort = contextEffortForRequest({
            experience,
            memoryEnabled: strataPageTools.memory,
            experimentalContextEffort: settings.experimentalContextEffort,
            contextEffortLevel: contextEffortRef.current,
          });

          const req = {
            body: {
              message,
              id,
              model: selectedModelRef.current,
              effort: selectedEffortRef.current,
              ...strataPageTools,
              speechFriendly: useSpeechFriendlyRef.current,
              ...(personaHost && unifiedPersonaRef.current?.session
                ? { personaSessionId: unifiedPersonaRef.current.session.id }
                : {}),
              experience: requestedExperience,
              timeZone: browserTimeZone(),
              ...(experience === "arcadia" ? { chatStyle: getChatStyle(id) } : {}),
              ...(strataPageId ? { strataPageId } : {}),
              zeroDataRetention: settings.zeroDataRetention,
              coalescenceMode: settings.coalescenceMode,
              experimentalKnowledgeCapsuleTitles: settings.experimentalKnowledgeCapsuleTitles,
              ...(contextEffort ? { contextEffort } : {}),
              // Signed per-thread intent and persona; the server verifies before using either.
              ...(requestedExperience === "arcadia" && settings.experimentalThreadTuning
                ? { threadTuning: threadTuningTokens(id) }
                : {}),
              // Arcadia multitask dashboard: explicit orchestrator vs subagent destination.
              // Sent only while Multiagent is enabled; the server checks the saved thread flag.
              ...(experience === "arcadia" && multitaskSendTargetRef.current
                ? { multitaskSendTarget: multitaskSendTargetRef.current }
                : {}),
              // Only include persistedSchemas in payload if true
              ...(usePersistedSchemas.current ? { persistedSchemas: true } : {}),
              ...(diagramNodeLinksRef.current.length > 0
                ? { diagramNodeLinks: diagramNodeLinksRef.current }
                : {}),
            },
          };

          logger.log("chat", `Request being sent: ${JSON.stringify(req, null, 2)}`);

          return req;
        },
        onResumeCheck(threadId) {
          const check = { threadId, pending: true };

          setResumeCheck(check);

          return (notice) => {
            setResumeCheck((current) =>
              current === check ? { threadId, pending: false } : current
            );
            if (notice) setTurnNotice({ threadId, notice });
          };
        },
      }),
      onData: (data) => {
        /** Side channel for UI events */
        logger.log("chat", JSON.stringify(data, null, 2));

        if (data.type === "data-persona-receipt") {
          const parsed = PersonaReceiptSchema.safeParse(data.data);

          if (parsed.success) unifiedPersonaRef.current?.recordReceipt(parsed.data);
        } else if (data.type === "data-kanban") {
          const parsed = safeParseKanbanCommand(data.data);

          if (parsed.ok && id) {
            applyKanbanCommand(id, parsed.command);
          }
        } else if (data.type === "data-mise") {
          const parsed = safeParseMiseCommand(data.data);

          if (parsed.ok && id) {
            applyMiseCommand(id, parsed.command);
          }
        } else if (data.type === "data-mem0-get") {
          const payload = data.data as { memories?: { memory: string }[] };

          setMem0Retrieved(payload.memories ?? []);
          setMem0Added([]);
        } else if (data.type === "data-mem0-update") {
          const payload = data.data as { memories?: { memory: string }[] };

          setMem0Added(payload.memories ?? []);
        } else if (data.type === "data-notification") {
          logger.log("chat", `DATA_NOTIFICATION ${JSON.stringify(data.data, null, 2)}`);
          const dataObject = data.data as { message?: string };

          if (dataObject.message === "chat-title-generated") {
            refreshSidebarChats();
          }
        } else if (data.type === "data-aiAction") {
          logger.log("chat", `DATA_AIACTION ${JSON.stringify(data.data, null, 2)}`);

          const dataObject = data.data as {
            action: ChatAIActionEnum;
            message?: string;
            sources?: ExaSearchResultSource[];
            /** Emitted by memory search tool progress (server stream). */
            query?: string;
          };

          switch (dataObject.action) {
            case ChatAIActionEnum.Reasoning:
              setAiAction({
                action: ChatAIActionEnum.Reasoning,
                message: dataObject.message,
              });
              break;
            case ChatAIActionEnum.Tool:
              let toolName = undefined;

              if (dataObject.message) {
                toolName = dataObject.message.split(": ")[1];
              }
              switch (toolName) {
                case "web_search":
                  setAiAction((prev) => {
                    let sources: ExaSearchResultSource[] | undefined = undefined;

                    if (prev && prev.action === ChatAIActionEnum.Search) {
                      sources = [...(prev.sources ?? []), ...(dataObject.sources ?? [])];
                      // Make sources unique based on id
                      sources = sources.filter(
                        (source, index, self) => index === self.findIndex((t) => t.id === source.id)
                      );
                    } else {
                      sources = dataObject.sources;
                    }

                    return {
                      action: ChatAIActionEnum.Search,
                      message: dataObject.message,
                      sources: sources,
                    };
                  });
                  break;
                case "memory_search":
                  setAiAction({
                    action: ChatAIActionEnum.Memory,
                    message: dataObject.message,
                  });
                  break;
                default:
                  setAiAction({
                    action: ChatAIActionEnum.Tool,
                    message: dataObject.message,
                  });
                  break;
              }
              break;
            case ChatAIActionEnum.Memory: {
              const q = dataObject.query?.trim();

              setAiAction({
                action: ChatAIActionEnum.Memory,
                message:
                  q && q.length > 0
                    ? `Searching memories for "${q.length > 56 ? `${q.slice(0, 56)}…` : q}"`
                    : (dataObject.message ?? "Searching memories..."),
              });
              break;
            }
            default:
              setAiAction({
                action: dataObject.action,
                message: dataObject.message,
                sources: dataObject.sources,
              });
              break;
          }
        } else if (data.type === "data-context-budget") {
          setStreamContextBudget(withLastTurnSnapshot(data.data as ContextBudgetEstimate));
        } else if (data.type === "data-multitask-routing") {
          applyInboundDispatchRef.current?.(
            data.data as import("@/lib/schemas/thought-routing").MultitaskInboundDispatch
          );
        } else if (data.type === "data-multitask-worker") {
          applyAwarenessEventRef.current?.(
            data.data as import("@/lib/schemas/subagent-runtime").WorkerAwarenessEvent
          );
        }
      },
      onError: (error) => {
        logger.error("chat", `ERROR ${JSON.stringify(error, null, 2)}`);
        setAiAction({ action: ChatAIActionEnum.Errored, message: undefined });
        errorRef.current = error;
        setChatError(error);
        const spendNotice = spendLimitApiRef.current?.refuseFromError(error);
        const errorMessage = getChatErrorMessage(error);

        if (!spendNotice) toast.error(errorMessage);
        logger.error("chat", `Chat onError: ${errorMessage}`);
      },
      onFinish: () => {
        setAiAction(undefined);
        setContextBudgetRefreshKey((key) => key + 1);
      },
    });

  const { transcript, cursor, newerCursor, prepend } = useThreadHistory(id, chatData, messages);

  // Active on/off is bound to this thread only — not a user-wide sticky flag.
  usePersonaScope(personaHost && id ? chatPersonaScope(id) : null);

  /**
   * Photos sent to the persona also update its picture of the painting. The chat model sees the
   * image itself either way; this keeps chat and voice on the same running state.
   */
  const sendMessageWithPersona = useCallback<typeof sendMessage>(
    (message, options) => {
      const persona = unifiedPersonaRef.current;
      const files = message && "files" in message ? message.files : undefined;
      const image = Array.isArray(files)
        ? files.find((file) => file.mediaType?.startsWith("image/") && file.url)
        : undefined;

      if (personaHost && persona?.session && image) {
        const note =
          message && "text" in message && typeof message.text === "string" ? message.text : "";

        void blobFromUrl(image.url).then((blob) =>
          persona.analyzePhoto(blob, note === "Sent with attachments" ? undefined : note)
        );
      }

      return sendMessage(message, options);
    },
    [personaHost, sendMessage]
  );

  /** User messages the persona heard and let pass, each with its receipt. */
  const heardMarks = useMemo(() => {
    if (!personaActive) return undefined;
    const marks: Record<string, { label: string; pulseKey: number | null }> = {};
    const receipts = unifiedPersona?.receipts ?? {};

    transcript.forEach((message, index) => {
      if (message.role !== "user") return;
      const next = transcript[index + 1];
      const inFlight = index === transcript.length - 1 && status !== "ready";
      const receipt = receipts[message.id];

      if (receipt?.disposition === "respond" || inFlight || (next && next.role !== "user")) return;
      marks[message.id] = { label: receipt?.label ?? "Heard", pulseKey: receipt?.at ?? null };
    });

    return marks;
  }, [transcript, personaActive, status, unifiedPersona?.receipts]);
  const isCheckingStream = resumeCheck.threadId !== id || resumeCheck.pending;
  const messageCountRef = useRef(messages.length);

  messageCountRef.current = messages.length;
  const lastMessageIdRef = useRef<string | undefined>(undefined);

  lastMessageIdRef.current = messages.at(-1)?.id;
  const openBtw = btw.open;
  const closeBtw = btw.close;
  const {
    open: openTuningPanel,
    close: closeTuningPanel,
    submit: submitTuningText,
    isOpen: tuningOpen,
    mode: tuningMode,
  } = tuning;
  const btwScopeKey = btwScope?.key;
  const openTuning = useCallback(
    (kind: "intent" | "persona") => {
      closeBtw();
      openTuningPanel(kind);
    },
    [closeBtw, openTuningPanel]
  );
  const closeTuning = useCallback(() => {
    closeTuningPanel();
    if (btwScopeKey) coreInputSnapshots.clearEphemeral(btwScopeKey);
  }, [closeTuningPanel, btwScopeKey]);
  /**
   * A tuning input that didn't land returns to the composer (unless a new draft is there). A
   * rejection also shakes it.
   */
  const bounceRejectedText = useCallback((text: string, shake: boolean) => {
    composerInjectSeq.current += 1;
    setComposerInject({ id: composerInjectSeq.current, text, onlyIfEmpty: true });
    const el = composerAnchorRef.current;

    if (!el || !shake) return;
    el.classList.remove("tt-reject");
    void el.offsetWidth;
    el.classList.add("tt-reject");
    el.addEventListener("animationend", () => el.classList.remove("tt-reject"), { once: true });
  }, []);
  const submitTuning = useCallback(
    async (text: string, kind?: "intent" | "persona") => {
      const result = await submitTuningText(text, kind);

      if (!result.ok && text.trim()) bounceRejectedText(text, result.rejected);
    },
    [submitTuningText, bounceRejectedText]
  );
  const sendStateRef = useRef({ id, status, isCheckingStream });

  sendStateRef.current = { id, status, isCheckingStream };
  const refreshBudgetAfterCompact = useCallback((compactedThreadId: string) => {
    if (sendStateRef.current.id === compactedThreadId) setContextBudgetRefreshKey((key) => key + 1);
  }, []);
  const { compact: runArcadiaCompact, notice: compactionNotice } = useArcadiaCompact(
    threadId,
    refreshBudgetAfterCompact
  );
  const slashCommands = useMemo(
    () =>
      experience === "arcadia" && threadId
        ? {
            btw: (question: string) => {
              if (messageCountRef.current === 0) {
                toast.info("/btw asks about this thread, so it needs a message first.");

                return false;
              }
              closeTuningPanel();
              openBtw(question);
            },
            compact: (argument: string) => {
              const lastMessageId = lastMessageIdRef.current;

              if (!lastMessageId) {
                toast.info("/compact needs a message in this thread first.");

                return;
              }
              closeTuningPanel();
              void runArcadiaCompact(argument, lastMessageId);
            },
            ...(threadTuningEnabled
              ? {
                  intent: (argument: string) => {
                    openTuning("intent");
                    if (argument) void submitTuning(argument, "intent");
                  },
                  persona: (argument: string) => {
                    openTuning("persona");
                    if (argument) void submitTuning(argument, "persona");
                  },
                }
              : {}),
          }
        : undefined,
    [
      experience,
      threadId,
      openBtw,
      closeTuningPanel,
      threadTuningEnabled,
      openTuning,
      submitTuning,
      runArcadiaCompact,
    ]
  );
  const sendMessageIfIdle = useCallback<typeof sendMessage>(
    async (...args) => {
      const current = sendStateRef.current;

      if (
        current.isCheckingStream ||
        current.status === "submitted" ||
        current.status === "streaming" ||
        pendingSendRef.current?.threadId === current.id
      )
        return;

      const submission = { threadId: current.id };

      pendingSendRef.current = submission;
      spendLimitApiRef.current?.captureSend(args[0]);
      setTurnNotice(null);
      // An accepted send completes the matching first steps in the Guide.
      if (threadSurface) onboardingActions.completeStep("first-message");
      if (threadSurface === "arcadia") onboardingActions.completeStep("try-arcadia");
      try {
        await sendMessageWithPersona(...args);
      } finally {
        if (pendingSendRef.current === submission) pendingSendRef.current = null;
      }
    },
    [threadSurface, sendMessageWithPersona]
  );
  const clearSpendComposer = useCallback(() => {
    composerInjectSeq.current += 1;
    setComposerInject({ id: composerInjectSeq.current, text: "" });
  }, []);
  const spendLimit = useSpendLimitStrip({
    threadId: id,
    surfaceIdle: !btw.isOpen && !tuning.isOpen && !isCheckingStream,
    status,
    sendMessage: sendMessageIfIdle as (message: { text: string; files?: unknown }) => unknown,
    onClearComposer: clearSpendComposer,
  });

  spendLimitApiRef.current = {
    refuseFromError: spendLimit.refuseFromError,
    captureSend: spendLimit.captureSend,
  };
  const choiceActions = useMemo(
    () => ({
      submit: (reply: ChoiceReply, text: string) => {
        void sendMessageIfIdle({ text, metadata: { genUiChoice: reply } });
      },
    }),
    [sendMessageIfIdle]
  );
  // While the tuning panel is open, CoreInput's send goes to the tuning intake instead.
  const tuningSendMessage = useCallback<typeof sendMessage>(
    async (message) => {
      const text =
        message && "text" in message && typeof message.text === "string" ? message.text : "";

      await submitTuning(text);
    },
    [submitTuning]
  );
  const noopStop = useCallback(async () => {}, []);

  // Message dissection: a reply morphs into a card that takes the thread's space. The
  // conversation stays mounted underneath (invisible, unreachable), so its scroll position survives.
  const conversationStageRef = useRef<HTMLDivElement | null>(null);

  usePerfChatReady({
    threadId: id,
    stage: conversationStageRef,
    composer: composerAnchorRef,
    checkingStream: isCheckingStream,
    hidden: conversationHidden,
    emptyPicker:
      !transcript.length &&
      !personaActive &&
      experience === "arcadia" &&
      !confineInMultitaskDashboard,
  });
  const dissectScrollTopRef = useRef<number | null>(null);
  const [dissection, setDissection] = useState<{
    messageId: string;
    phase: DissectionPhase;
  } | null>(null);
  const conversationScroller = () =>
    conversationStageRef.current?.querySelector<HTMLElement>(".conversation-scroll") ?? null;
  const openDissection = useCallback((messageId: string) => {
    dissectScrollTopRef.current = conversationScroller()?.scrollTop ?? null;
    setDissection({ messageId, phase: "open" });
  }, []);
  const requestCloseDissection = useCallback(() => {
    // Put the thread back where it was first, so the card lands on its reply.
    const scroller = conversationScroller();
    const top = dissectScrollTopRef.current;

    // Used once: a send also closes, and a kept position would pull the thread back to this reply.
    dissectScrollTopRef.current = null;
    if (scroller && top != null && Math.abs(scroller.scrollTop - top) > 1) {
      scroller.scrollTop = top;
    }
    setDissection((current) =>
      current?.phase === "open" ? { ...current, phase: "closing" } : current
    );
  }, []);
  const finishCloseDissection = useCallback(() => setDissection(null), []);
  // Every reply reads this, so it must not change when the card opens or closes.
  const dissectionControls = useMemo(
    () => ({
      open: openDissection,
      prefetch: (message: Pick<UIMessage, "id" | "parts">) => {
        void loadMessageDissectionLayer().catch(() => undefined);
        void prefetchDissectionTitle(id, message);
      },
    }),
    [openDissection, id]
  );
  const dissectionOpen = dissection?.phase === "open";

  // A send, or another thread, returns to the conversation.
  useEffect(() => {
    if (status === "submitted") requestCloseDissection();
  }, [status, requestCloseDissection]);
  useEffect(() => {
    dissectScrollTopRef.current = null;
    setDissection(null);
  }, [id]);

  /** Like `sendMessageIfIdle`, but rejects while busy so the caller can say so. */
  const sendTextOrThrow = useCallback(
    async (text: string) => {
      const current = sendStateRef.current;

      if (
        current.isCheckingStream ||
        current.status === "submitted" ||
        current.status === "streaming" ||
        pendingSendRef.current?.threadId === current.id
      ) {
        throw new Error("Conversation is busy. Try again when the current turn finishes.");
      }
      await sendMessageIfIdle({ text });
    },
    [sendMessageIfIdle]
  );
  const genUiChatActions = useMemo(() => ({ send: sendTextOrThrow }), [sendTextOrThrow]);

  useEffect(() => {
    if (!onRegisterSend) return;
    onRegisterSend(sendTextOrThrow);

    return () => onRegisterSend(null);
  }, [onRegisterSend, sendTextOrThrow]);

  useEffect(() => {
    onStatusChange?.(status);
  }, [onStatusChange, status]);

  useBackgroundThreadMessages({
    threadId: id,
    newerCursor,
    enabled: experience === "arcadia" && (arcadiaMultitask?.hasSubagentThreads ?? false),
    status,
    setMessages,
  });

  // Ambient awareness: while this thread is on screen, a live voice session is told its title,
  // latest messages and rolling summary — re-pushed after each finished exchange.
  useVoiceScreenContext(useChatVoiceSurface(chatData?.thread.id, messages, status));

  if (streamBudgetThreadId !== id) {
    setStreamBudgetThreadId(id);
    setStreamContextBudget(getLatestContextBudgetFromMessages(messages));
    setContextBudgetRefreshKey(0);
  }

  // The composer's next-send estimate tokenizes the thread. While a reply is in flight it gets
  // the messages from when the turn started, so it doesn't re-count the reply on every chunk.
  const replyInFlight = status === "submitted" || status === "streaming";
  const [budgetMessages, setBudgetMessages] = useState({ threadId: id, messages: transcript });

  if (
    budgetMessages.messages !== transcript &&
    (!replyInFlight || budgetMessages.threadId !== id)
  ) {
    setBudgetMessages({ threadId: id, messages: transcript });
  }

  // Send initial message if provided
  useEffect(() => {
    if (
      initialMessage &&
      !initialMessageSent.current &&
      messages.length === 0 &&
      !isCheckingStream &&
      status === "ready"
    ) {
      initialMessageSent.current = true;
      sendMessageIfIdle({ text: initialMessage });
    }
  }, [initialMessage, messages.length, status, isCheckingStream, sendMessageIfIdle]);

  useEffect(() => {
    const fromMessages = getLatestContextBudgetFromMessages(messages);

    setStreamContextBudget((current) => {
      if (current?.lastTurn) return current;
      if (!fromMessages) return current;

      return fromMessages;
    });
  }, [messages]);

  useEffect(() => {
    const streaming = status === "streaming" || status === "submitted";

    if (wasStreamingRef.current && status === "ready") {
      setContextBudgetRefreshKey((key) => key + 1);
    }

    // Sidebar working signal: the server marks the stream when the first chunk is on its way.
    if (status === "streaming" && !wasStreamingRef.current) nudgeSidebarActivity();
    if (wasStreamingRef.current && !streaming) nudgeSidebarActivity();

    wasStreamingRef.current = streaming;
  }, [status]);

  useEffect(() => {
    if (experience !== "arcadia" || !id) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "." || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.repeat) {
        return;
      }

      if (isEditableEventTarget(e.target)) return;

      e.preventDefault();
      setArcadiaSettingsOpen(true);
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [experience, id]);

  /**
   * Stops following the reply here and frees the composer. The server keeps generating, as it
   * does after navigation, so the notice says so rather than claiming it was cancelled.
   */
  const handleStop = useCallback(async () => {
    setTurnNotice({ threadId: id, notice: "detached" });
    setAiAction(undefined);
    await stop();
  }, [id, stop]);

  return (
    <DiagramNodeLinksProvider linksRef={diagramNodeLinksRef}>
      <DiagramTakeoverProvider>
        <div
          ref={chatRootRef}
          data-arcadia-chat-root
          data-thread-prerender={prerender ? "" : undefined}
          data-thread-surface={threadSurface ?? undefined}
          className={[
            threadLayout.frame,
            conversationHidden ? "h-auto" : "h-full",
            confineInMultitaskDashboard ? "max-h-none" : threadLayout.viewport,
            overlayComposer || ticketBeside ? "relative" : "",
            // The open ticket's own width, so it covers neither the transcript nor the composer.
            ticketBeside ? "pr-96" : "",
          ].join(" ")}
        >
          <MessageDissectionProvider value={dissectionControls}>
            {/* The stage ends above the dock. Only the transcript extends behind it. */}
            <div
              ref={conversationStageRef}
              className={[
                "composer-clearance relative min-h-0 w-full flex-1 flex-col",
                conversationHidden ? "hidden" : "flex",
              ].join(" ")}
              style={
                {
                  "--dissection-chat-fade-ms": `${DISSECTION_CHAT_FADE_MS}ms`,
                  "--cpl-exit-s": `${CHAT_PAGE_LOADING_EXIT_S}s`,
                } as CSSProperties
              }
            >
              <Conversation
                aria-hidden={conversationHidden || dissectionOpen || undefined}
                // An attribute, not a class: Chromium restyles the thread when its class changes.
                data-dissection-thread={dissectionOpen ? "hidden" : "shown"}
                // Not for the card: `inert` restyles every node in the thread on open and close.
                inert={conversationHidden || undefined}
                className={[
                  "flex-1",
                  "min-h-0",
                  "w-full",
                  overlayComposer
                    ? "composer-clearance absolute inset-x-0 top-0 -bottom-[var(--arcadia-composer-height,0px)] [&_.conversation-scroll]:[scrollbar-gutter:auto]! [&_.conversation-scroll]:scroll-pb-(--arcadia-composer-height) [&_.conversation-scroll]:scroll-pt-[var(--arcadia-header-height,0px)]"
                    : "relative",
                  conversationHidden ? "hidden" : "flex",
                  "flex-col",
                  "items-center",
                  "overflow-x-hidden",
                  "overscroll-x-none",
                ].join(" ")}
              >
                {experience === "arcadia" && id && !confineInMultitaskDashboard ? (
                  <ChatThreadStyleOverlay threadId={id} visible={messages.length > 0} />
                ) : null}
                <GenUIChatActionsContext.Provider value={genUiChatActions}>
                  <ChoiceProvider
                    actions={choiceActions}
                    disabled={replyInFlight || isCheckingStream || tuningOpen || btw.isOpen}
                    messages={transcript}
                  >
                    <ChatThread
                      aiActionPayload={aiAction}
                      chatId={id}
                      openAtLatest={threadSurface ? hydrated : undefined}
                      compactionNotice={compactionNotice}
                      history={cursor !== undefined ? { threadId: id, cursor, prepend } : undefined}
                      status={status}
                      turnNotice={visibleTurnNotice({
                        notice: turnNotice?.threadId === id ? turnNotice.notice : null,
                        status,
                        lastMessageRole: messages.at(-1)?.role,
                      })}
                      contentClassName={
                        overlayComposer
                          ? [
                              "composer-clearance pb-[calc(var(--arcadia-composer-height,0px)+var(--spacing-inset-sm))]",
                              // The multiagent header floats over the transcript on a phone: clear it,
                              // so the first message starts below it and later ones scroll under it.
                              // Never less than the thread's own top padding (pt-16) beside the chrome.
                              confineInMultitaskDashboard &&
                                "pt-[max(var(--arcadia-header-height,0px),calc(var(--spacing)*16))]",
                            ]
                              .filter(Boolean)
                              .join(" ")
                          : persona === "remy"
                            ? MEMORY_PANEL_RESERVE_PADDING
                            : undefined
                      }
                      heardMarks={heardMarks}
                      messages={transcript}
                      renderEmptyState={
                        personaActive && !confineInMultitaskDashboard
                          ? () => <PersonaStarters />
                          : experience === "arcadia" && !confineInMultitaskDashboard
                            ? () => (
                                <ChatStylePicker
                                  chatId={id}
                                  starterKey={arcadiaStarterKey}
                                  onStarterKeyChange={setArcadiaStarterKey}
                                />
                              )
                            : undefined
                      }
                    />
                  </ChoiceProvider>
                </GenUIChatActionsContext.Provider>
                {persona === "remy" && (
                  <MemoryEphemeralCards
                    overlay
                    added={mem0Added}
                    autoClearMs={12000}
                    retrieved={mem0Retrieved}
                  />
                )}
                <ConversationScrollButton
                  className={
                    overlayComposer
                      ? "composer-clearance bottom-[calc(var(--arcadia-composer-height,0px)+var(--spacing-inset-lg))]"
                      : "bottom-14"
                  }
                  style={overlayComposer ? INHERIT_COMPOSER_HEIGHT : undefined}
                />
              </Conversation>
              {/*
               * Always mounted, so the card never arrives or leaves as the thread's sibling: WebKit
               * restyles every earlier sibling (here, the whole thread) when a last child changes.
               */}
              <div className="composer-clearance contents" data-dissection-host>
                {dissectionOpen ? (
                  // Takes the thread's pointer input while it is hidden, below the composer dock.
                  <div
                    aria-hidden
                    className={[
                      "absolute inset-x-0 top-0",
                      overlayComposer
                        ? "composer-clearance -bottom-(--arcadia-composer-height)"
                        : "bottom-0",
                    ].join(" ")}
                    data-dissection-shield
                    style={overlayComposer ? INHERIT_COMPOSER_HEIGHT : undefined}
                  />
                ) : null}
                {/*
                 * The card's code loads on first use. Without a boundary here the page's own takes
                 * over: the thread flashes to its loading skeleton, and the card is revealed before
                 * the stage it measures, so it is never placed.
                 */}
                <Suspense fallback={null}>
                  {dissection ? (
                    <MessageDissectionLayer
                      messageId={dissection.messageId}
                      messages={transcript}
                      overlayComposer={overlayComposer}
                      phase={dissection.phase}
                      stageRef={conversationStageRef}
                      threadId={id}
                      onClosed={finishCloseDissection}
                      onRequestClose={requestCloseDissection}
                    />
                  ) : null}
                </Suspense>
              </div>
            </div>
          </MessageDissectionProvider>
          <div
            ref={overlayComposer ? observeComposerDock : undefined}
            className={[
              threadLayout.dock,
              overlayComposer
                ? "pointer-events-none relative z-10 mt-auto [--arcadia-composer-height:initial] before:pointer-events-none before:absolute before:inset-x-4 before:bottom-0 before:h-6 before:mask-t-from-50% before:bg-background/75 before:backdrop-blur-xl sm:before:inset-x-7 md:before:h-12"
                : conversationHidden
                  ? ""
                  : "-mt-10",
            ].join(" ")}
          >
            <div
              className={[threadLayout.composer, overlayComposer ? "pointer-events-auto" : ""].join(
                " "
              )}
            >
              {persona === "remy" && (
                <Sheet>
                  <SheetTrigger asChild>
                    <button
                      className="flex items-center gap-2 text-xs text-muted-foreground hover:text-cyan-600 dark:hover:text-cyan-400 transition-colors"
                      type="button"
                    >
                      <BrainCircuit className="size-3.5" />
                      View persisted memory
                    </button>
                  </SheetTrigger>
                  <SheetContent
                    overlayPriority
                    className="w-full sm:max-w-md overflow-y-auto flex flex-col top-0 bottom-20 right-0 h-auto border-t-0"
                    side="right"
                  >
                    <SheetHeader>
                      <SheetTitle className="sr-only">Persisted memory</SheetTitle>
                    </SheetHeader>
                    <MemoryLens className="flex-1 min-h-0" variant="sheet" />
                  </SheetContent>
                </Sheet>
              )}
              <AnimatePresence initial={false}>
                {tuning.isOpen && tuningMode ? (
                  <ThreadTuningPanel
                    key={tuning.sessionKey}
                    className="absolute inset-x-0 bottom-full z-30 mb-2"
                    error={tuning.error}
                    exchange={tuning.exchange}
                    mode={tuningMode}
                    starters={tuning.starters}
                    submitting={tuning.submitting}
                    tuning={tuning.tuning}
                    onClear={tuning.clear}
                    onClose={closeTuning}
                    onModeChange={tuning.setMode}
                    onStarter={(text) => {
                      composerInjectSeq.current += 1;
                      setComposerInject({ id: composerInjectSeq.current, text });
                    }}
                  />
                ) : btw.isOpen ? (
                  <BtwPanel
                    key={btw.sessionId}
                    className="absolute inset-x-0 bottom-full z-30 mb-2"
                    error={btw.error}
                    messages={btw.messages}
                    status={btw.status}
                    onClose={btw.close}
                    onShowTicket={sideTicket.open}
                  />
                ) : null}
              </AnimatePresence>
              {composerSlot}
              {!btw.isOpen && !tuningOpen ? (
                <UsageLimitStrip
                  className={overlayComposer ? "bg-background" : undefined}
                  view={spendLimit.view}
                  onTryNow={spendLimit.tryNow}
                  onWaitForMe={spendLimit.waitForMe}
                />
              ) : null}
              <div
                ref={composerAnchorRef}
                className={prerender ? "relative" : undefined}
                style={threadTuningEnabled ? (threadTuningMotionVars as CSSProperties) : undefined}
              >
                {/* Paint the same controls as the loading route while CoreInput measures
                    the pane and attaches the editable surface. */}
                {prerender && <CoreInputShell compact={compactComposer} />}
                {/* While a /btw side thread is open it owns the composer: sends, status,
                    and settings all switch to it, then snap back when it closes. */}
                <CoreInput
                  // CoreInput Next is Arcadia's composer (COA-934); Settings can switch it back.
                  presentation={compactComposer ? "next" : "classic"}
                  initialSettings={initialComposerSettings}
                  chatId={chatData?.thread.id}
                  clearError={
                    tuningOpen ? tuning.clearError : btw.isOpen ? btw.clearError : clearError
                  }
                  disabled={btw.isOpen || tuningOpen ? false : isCheckingStream}
                  composerInject={composerInject}
                  enableMarkdownInputPreview={
                    experience === "arcadia" && experimentalArcadiaMarkdownPreview
                  }
                  error={tuningOpen ? undefined : btw.isOpen ? btw.error : (error ?? chatError)}
                  featureHints={
                    threadSurface != null &&
                    !btw.isOpen &&
                    !tuningOpen &&
                    messages.some((message) => message.role === "assistant")
                  }
                  hideWebMemorySpeechToggles={
                    experience === "strata_page" && Boolean(assistantSession)
                  }
                  initialDraft={initialDraft}
                  isBlankChat={messages.length === 0 && persona !== "strata"}
                  modelRef={selectedModelRef}
                  effortRef={selectedEffortRef}
                  personaEnabled={personaHost && !btw.isOpen}
                  sendMessage={
                    tuningOpen
                      ? tuningSendMessage
                      : btw.isOpen
                        ? btw.sendMessage
                        : sendMessageIfIdle
                  }
                  status={
                    tuningOpen
                      ? tuning.submitting
                        ? "submitted"
                        : "ready"
                      : btw.isOpen
                        ? btw.status
                        : status
                  }
                  stop={tuningOpen ? noopStop : btw.isOpen ? btw.stop : handleStop}
                  snapshotScope={btw.isOpen || tuningOpen ? btwScope : threadScope}
                  contextEffortRef={contextEffortRef}
                  slashCommands={slashCommands}
                  sideThreadKey={tuningOpen ? tuning.sessionKey : btw.sessionId}
                  submitBinding={
                    requestedExperience === "arcadia" ? arcadiaSubmitBinding : undefined
                  }
                  lessons={
                    threadSurface != null
                      ? {
                          surface: threadSurface,
                          hasReply: messages.some((message) => message.role === "assistant"),
                          paused: btw.isOpen || tuningOpen,
                        }
                      : undefined
                  }
                  placeholder={
                    tuningOpen
                      ? tuningMode === "persona"
                        ? "How should this thread answer?"
                        : "What are you working on?"
                      : btw.isOpen
                        ? "Ask a side question…"
                        : undefined
                  }
                  threadTuning={
                    threadTuningEnabled
                      ? {
                          enabled: true,
                          panelOpen: tuningOpen && tuningMode === "intent",
                          pinned: tuning.tuning?.intent
                            ? {
                                label: tuning.tuning.intent.view.label,
                                modelId: tuning.tuning.intent.view.modelId,
                                modelName: tuning.tuning.intent.view.modelName,
                              }
                            : null,
                          onEdit: () =>
                            tuningOpen && tuningMode === "intent"
                              ? closeTuning()
                              : openTuning("intent"),
                        }
                      : undefined
                  }
                  useMemoriesRef={useMemoriesRef}
                  useSpeechFriendlyRef={useSpeechFriendlyRef}
                  useWebSearchRef={useWebSearchRef}
                  streamContextBudget={streamContextBudget}
                  contextBudgetRefreshKey={contextBudgetRefreshKey}
                  partialHistory={Boolean(cursor)}
                  threadMessages={budgetMessages.messages}
                  experience={experience as ChatExperience | undefined}
                  chatStyle={experience === "arcadia" && id ? getChatStyle(id) : undefined}
                  onErrorCleared={() => setChatError(undefined)}
                  onComposerTextChange={spendLimit.noteComposerText}
                />
              </div>
            </div>
          </div>
          {sideTicket.ticket ? (
            <SideTicket
              beside={ticketFitsBeside}
              open={sideTicket.isOpen}
              ticket={sideTicket.ticket}
              onClose={sideTicket.close}
            />
          ) : null}
          <DiagramTakeoverShell />
          {experience === "arcadia" && id && arcadiaSettingsOpen !== undefined ? (
            <ArcadiaChatSettingsDialog
              chatId={id}
              initialTitle={chatData?.thread.title}
              open={arcadiaSettingsOpen}
              onOpenChange={setArcadiaSettingsOpen}
            />
          ) : null}
        </div>
      </DiagramTakeoverProvider>
    </DiagramNodeLinksProvider>
  );
};
