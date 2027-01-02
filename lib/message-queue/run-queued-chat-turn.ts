import "server-only";

import type {
  MessageSendQueuePayload,
  MessageSendQueueRow,
} from "@/lib/schemas/message-send-queue";

import { randomUUID } from "crypto";

import {
  createUIMessageStream,
  createUIMessageStreamResponse,
  consumeStream,
  type UIMessage,
} from "ai";

import { getThreadHasTitle } from "@/data/supabase/chat";
import { isAdminUser } from "@/data/supabase/profiles";
import { resolveChatModel } from "@/lib/api/resolve-chat-model";
import { loadMainChatTurnContext, getContextMessageLimit } from "@/lib/api/chat-turn-context";
import { loadArcadiaChatTurnContext } from "@/lib/api/arcadia-chat-turn-context";
import { scheduleArcadiaContextCondensation } from "@/lib/api/schedule-arcadia-context-condensation";
import {
  assertLlmInputWithinHardCap,
  estimateLlmInputTokens,
} from "@/lib/api/llm-input-token-guard";
import { buildBudgetFromAssembledTurn } from "@/lib/api/main-chat-context-budget";
import { convertChatModelMessages } from "@/lib/api/chat-model-messages";
import { computeMainChatMaxSteps } from "@/lib/api/chat-max-steps";
import {
  appendMainChatPostToolSystemFragments,
  appendStrataMainChatSystemFragments,
  wrapSystemPromptWithResponseLength,
} from "@/lib/api/chat-system-prompt";
import { appendIntrospectionMainChatSystemFragments } from "@/lib/api/introspection-system-prompt";
import { runLLMChatStream } from "@/lib/api/run-llm-chat-stream";
import { saveChat } from "@/lib/chat/chat-store";
import { ROUTE_PROBE_MICROS, spendGuard, spendLimitBody } from "@/lib/spend-guard";
import { stampTurnWithActivatedMemories } from "@/lib/chat/stamp-activated-memories";
import { expandActivatedMemoriesForModel } from "@/lib/memory/activated-thread-memories";
import { resolveMemoryEnabledForExperience } from "@/lib/chat/chat-experience";
import { getLastUserMessageText } from "@/lib/arcadia/help-response";
import { loadUserConnectorsForTurn } from "@/lib/connectors/durable-ergon-status";
import { startErgonConnectionSnapshot } from "@/lib/llm/ergon-config";
import { compileChatTools } from "@/lib/llm/compile-chat-tools";
import { tryStrataPermissionCommand } from "@/lib/api/strata-permission";
import { strataAccess } from "@/lib/llm/strata-toolset/access";
import { getHardSetSubagent } from "@/lib/llm/subagents/hard-set/registry";
import { getChatModel } from "@/lib/llm/helpers";
import { createLogger } from "@/lib/logger";
import { AUTO_CHAT_MODEL_ID, ChatModels, DEFAULT_CHAT_MODEL } from "@/lib/schemas/chat";
import { sendTargetFromQueueAgentId } from "@/lib/schemas/arcadia-multitask-send-target";
import { appendTurnSystemTail } from "@/lib/system-prompt/runtime-tail";
import { ChatAIActionEnum, type ChatUIMessage } from "@/types/ai";
import {
  prepareArcadiaMultitaskTurn,
  type PrepareMultitaskTurnResult,
} from "@/lib/llm/subagents/orchestrator/prepare-multitask-turn";
import { createMultitaskTurnDeps } from "@/lib/llm/subagents/orchestrator/multitask-turn-deps";
import { withArcadiaOrchestratorTools } from "@/lib/llm/subagents/orchestrator/orchestrator-tools";
import { foldSystemNoticesForModel } from "@/lib/llm/subagents/threads/fold-system-notices";

const logger = createLogger("lib/message-queue/run-queued-chat-turn.ts");

/**
 * Runs one queued user message through the existing main-chat LLM path
 * (context → tools → runLLMChatStream) and consumes the stream server-side.
 * Does not open a client SSE connection — suitable for background dispatch.
 */
export async function runQueuedChatTurn(args: {
  item: MessageSendQueueRow;
  sbUserId: string;
  clerkUserId: string;
}): Promise<{ ok: true } | { ok: false; error: string; blockedBySpend?: true }> {
  const { item, sbUserId, clerkUserId } = args;

  if (item.payload?.subagentRun) {
    const { runQueuedSubagentTurn } = await import("@/lib/message-queue/run-queued-subagent-turn");

    return runQueuedSubagentTurn(item, sbUserId);
  }
  // Detached subagents already own an assignment hold. For ordinary queued messages,
  // pause before any durable write. The provider still reserves atomically per step.
  try {
    const status = await spendGuard.readSpendStatus(sbUserId, ROUTE_PROBE_MICROS);

    if (status.limited) {
      return {
        ok: false,
        blockedBySpend: true,
        error: spendLimitBody(status.scope, status.resumeAt).error,
      };
    }
  } catch {
    return { ok: false, blockedBySpend: true, error: "Usage limits can't be checked right now" };
  }

  const chatId = item.thread_id;
  const payload: MessageSendQueuePayload =
    item.payload && typeof item.payload === "object" ? item.payload : {};
  const experience = payload.experience;
  const memoryEnabled = resolveMemoryEnabledForExperience(experience, payload.memory);

  const heartbeatMessageId = item.payload?.heartbeatMessageId;
  const isHeartbeat = typeof heartbeatMessageId === "string";
  const userMessage: UIMessage = {
    id: isHeartbeat ? heartbeatMessageId : randomUUID(),
    role: isHeartbeat ? "system" : "user",
    parts: [
      {
        type: "text",
        text: isHeartbeat
          ? "Review the latest subagent update. Read the relevant subagent thread if needed, then give the user a concise update and any next steps. This is an automatic heartbeat, not a new message from the user."
          : item.body,
      },
    ],
  };

  let selectedModel = payload.model ? getChatModel(payload.model) : DEFAULT_CHAT_MODEL;
  const requestedModelId = selectedModel.id;

  if (selectedModel.id === AUTO_CHAT_MODEL_ID) {
    selectedModel = resolveChatModel({
      modelId: selectedModel.id,
      draftText: getLastUserMessageText(userMessage),
      experience,
      zeroDataRetention: payload.zeroDataRetention === true,
    });
  }

  const canonicalModel = ChatModels.find((m) => m.id === selectedModel.id);

  if (canonicalModel?.adminOnly) {
    const isAdmin = await isAdminUser(clerkUserId);

    if (!isAdmin) {
      selectedModel = DEFAULT_CHAT_MODEL;
    }
  }

  const assistantMessageId = randomUUID();
  const threadHasTitlePromise = getThreadHasTitle(chatId);
  // Started now so the reads overlap the message save instead of following it. The Ergon
  // connection is read once and shared by the tool gate and the worktable status. Neither promise
  // rejects: failures are logged and the turn runs without that data.
  const ergonConnectionPromise = startErgonConnectionSnapshot(sbUserId);
  const userConnectorsPromise =
    experience === "arcadia" ? loadUserConnectorsForTurn(sbUserId, ergonConnectionPromise) : null;

  const userMessageSave = isHeartbeat
    ? Promise.resolve()
    : saveChat({
        chatId,
        messages: [userMessage],
        useAdminForSave: true,
        ownerId: sbUserId,
      }).catch((err) => {
        logger.error("runQueuedChatTurn", "Failed to save user message", {
          err: err instanceof Error ? err.message : String(err),
        });
      });

  await userMessageSave;

  // SDK error chunks still drain successfully. After the message has been saved,
  // a retry could duplicate tool side effects, so surface a failure for manual review.
  let streamFailure: string | undefined;
  const stream = createUIMessageStream<ChatUIMessage>({
    onError: () => {
      streamFailure ??= "Queued turn interrupted";

      return streamFailure;
    },
    execute: async ({ writer }) => {
      writer.write({
        type: "data-aiAction",
        data: { action: ChatAIActionEnum.Processing, message: "Gathering context" },
        transient: true,
      });

      // Arcadia multitask: same path as /api/chat — subagents run in their own threads via
      // `after()` (nested inside the queue route's `after` drain).
      let multitask: PrepareMultitaskTurnResult | null = null;

      const userConnectors = userConnectorsPromise ? await userConnectorsPromise : null;

      if (experience === "arcadia") {
        multitask = await prepareArcadiaMultitaskTurn({
          chatId,
          ownerId: sbUserId,
          userText: isHeartbeat ? "" : getLastUserMessageText(userMessage),
          sendTarget: sendTargetFromQueueAgentId(item.target_agent_id),
          modelId: selectedModel.id,
          zeroDataRetention: payload.zeroDataRetention === true,
          writer,
          deps: createMultitaskTurnDeps({
            ownerId: sbUserId,
            clerkUserId,
            route: "/api/chat/queue",
          }),
          autonomous: isHeartbeat,
          userConnectors,
        });
      }

      const loadTurnContext =
        experience === "arcadia"
          ? () =>
              loadArcadiaChatTurnContext({
                logger,
                chatId,
                message: userMessage,
                memoryEnabled,
              })
          : () =>
              loadMainChatTurnContext({
                logger,
                chatId,
                message: userMessage,
                memoryEnabled,
                experience,
              });

      let {
        validatedMessages,
        systemPromptForRequest: afterContext,
        tokenBreakdown,
        packedMessageCount,
        totalThreadMessages,
        scheduleBackgroundCondensation,
        memoriesInjected,
        memoryContext,
        activatedMemories,
        lastSummarizedMessageId,
      } = await loadTurnContext();

      if (!isHeartbeat) {
        validatedMessages = await stampTurnWithActivatedMemories({
          chatId,
          validatedMessages,
          savedUserMessage: userMessage,
          activatedMemories,
          userMessageSave,
          ownerId: sbUserId,
        });
      }

      if (experience === "arcadia" && scheduleBackgroundCondensation) {
        scheduleArcadiaContextCondensation({
          chatId,
          modelId: selectedModel.id,
        });
      }

      let systemPromptForRequest = await appendStrataMainChatSystemFragments({
        systemPromptForRequest: afterContext,
        experience,
        strataPageId: undefined,
        sbUserId,
        strataAssistantPersona: undefined,
      });

      systemPromptForRequest = await appendIntrospectionMainChatSystemFragments({
        systemPromptForRequest,
        experience,
        chatId,
        sbUserId,
      });

      // The orchestrator's board, worktable, and routing change every turn: send them after the
      // conversation (see withTurnContext) so the system prompt stays cacheable. A subagent's
      // fragments are its fixed identity and stay in the system prompt.
      const turnContext =
        multitask?.role === "orchestrator" ? multitask.systemFragments : ([] as string[]);

      if (multitask && multitask.role !== "orchestrator") {
        for (const fragment of multitask.systemFragments) {
          systemPromptForRequest = `${systemPromptForRequest}\n\n${fragment}`;
        }
      }

      const messages = await convertChatModelMessages(
        foldSystemNoticesForModel(expandActivatedMemoriesForModel(validatedMessages))
      );
      const initialMessageCount = validatedMessages.length;

      const shellAgent = getHardSetSubagent(multitask?.hardSetAgentId);
      const strata = strataAccess(
        userMessage,
        Boolean(shellAgent || multitask?.role === "subagent")
      );

      if (
        await tryStrataPermissionCommand({
          access: strata,
          experience,
          sbUserId,
          assistantMessageId,
          chatId,
          writer,
          validatedMessages,
        })
      )
        return;
      const compiledTools = await compileChatTools({
        strataAccess: strata,
        ergonConnection: ergonConnectionPromise,
        userTimeZone: payload.timeZone,
        useSearch: shellAgent?.tools.webSearch ?? payload.webSearch ?? false,
        useResearch: shellAgent?.tools.research ?? false,
        useChronos: shellAgent?.tools.chronos ?? false,
        useErgonAgent: shellAgent?.tools.ergon ?? false,
        researchModelId: selectedModel.id,
        researchGenerationContext: { messages, system: systemPromptForRequest },
        useMemory: shellAgent?.tools.memory ?? payload.memory ?? false,
        useGetMoreMessages: shellAgent?.tools.chatHistory ?? payload.messageSearch ?? true,
        useKnowledgeSearch: false,
        experience,
        chatId,
        initialMessageCount,
        contextMessageIds: validatedMessages.map((contextMessage) => contextMessage.id),
        sbUserId,
        writer,
      });
      const { tools, toolInstructions } = withArcadiaOrchestratorTools(compiledTools, {
        multitask,
        orchestratorThreadId: chatId,
        deps: createMultitaskTurnDeps({ ownerId: sbUserId, clerkUserId, route: "/api/chat/queue" }),
        modelId: selectedModel.id,
        zeroDataRetention: payload.zeroDataRetention === true,
        memoryEnabled: shellAgent?.tools.memory ?? payload.memory ?? false,
        autonomous: isHeartbeat,
        currentUserMessage: isHeartbeat
          ? null
          : { id: userMessage.id, text: getLastUserMessageText(userMessage) },
        writer,
        userConnectors,
      });

      const toolNames = Object.keys(tools);
      const hasTools = toolNames.length > 0;
      const maxSteps = computeMainChatMaxSteps({ experience, hasTools });

      systemPromptForRequest = appendMainChatPostToolSystemFragments({
        systemPromptForRequest,
        hasTools,
        toolInstructions,
        speechFriendly: payload.speechFriendly,
        experience,
      });

      const turnTail = appendTurnSystemTail(
        wrapSystemPromptWithResponseLength(systemPromptForRequest, { experience }),
        { modelRoute: selectedModel.id }
      );
      const systemPromptWithLength = turnTail.prompt;
      const attachRuntimeDiagnostics = turnTail.snapshot ? await isAdminUser(clerkUserId) : false;

      const inputTokenEstimate = estimateLlmInputTokens({
        systemPrompt: [systemPromptWithLength, ...turnContext].join("\n\n"),
        toolInstructions,
        messages: validatedMessages,
      });

      try {
        assertLlmInputWithinHardCap(inputTokenEstimate);
      } catch (capError) {
        streamFailure = "Input too large for safe LLM call";
        logger.error("runQueuedChatTurn", "LLM input hard cap exceeded", {
          err: capError instanceof Error ? capError.message : String(capError),
        });
        writer.write({
          type: "data-aiAction",
          data: {
            action: ChatAIActionEnum.Errored,
            message: "Input too large for safe LLM call",
          },
          transient: true,
        });

        return;
      }

      const contextBudget = await buildBudgetFromAssembledTurn({
        modelId: requestedModelId,
        resolvedModelId: selectedModel.id,
        draftMessage: userMessage,
        validatedMessages,
        contextSystemPrompt: afterContext,
        finalSystemPrompt: [systemPromptWithLength, ...turnContext].join("\n\n"),
        toolInstructions,
        activeToolNames: toolNames,
        tokenBreakdown,
        packedMessageCount,
        totalThreadMessages,
        contextMessageLimit:
          experience === "arcadia" ? undefined : getContextMessageLimit(experience),
        memoriesInjected,
        memoryContext,
        lastSummarizedMessageId: lastSummarizedMessageId ?? null,
        recordLastTurn: true,
        runtime: attachRuntimeDiagnostics ? (turnTail.snapshot ?? undefined) : undefined,
      });

      writer.write({ type: "data-context-budget", id: "context-budget", data: contextBudget });

      writer.write({
        type: "data-aiAction",
        data: { action: ChatAIActionEnum.Processing, message: "Thinking..." },
        transient: true,
      });

      await runLLMChatStream({
        onStreamFailure: (reason) => {
          streamFailure ??=
            reason === "budget"
              ? "Usage limit reached during a queued turn. Check the conversation before retrying."
              : "Queued turn interrupted";
        },
        writer,
        contextBudget,
        logger,
        chatId,
        sbUserId,
        clerkUserId,
        assistantMessageId,
        selectedModel,
        effort: payload.effort,
        messages,
        systemPromptWithLength,
        turnContext,
        tools,
        hasTools,
        maxSteps,
        isZeroDataRetention: payload.zeroDataRetention === true,
        coalescenceMode: false,
        memoryEnabled,
        experience,
        userMessage,
        threadHasTitlePromise,
      });
    },
  });

  try {
    // Drain via the same response helper as /api/chat so execute() runs and
    // runLLMChatStream persists the assistant turn. Mark the thread busy with a
    // queue sentinel so concurrent dispatch sees active_stream_id until onFinish clears it.
    const response = createUIMessageStreamResponse({
      stream,
      async consumeSseStream({ stream: sseStream }) {
        await saveChat({
          chatId,
          activeStreamId: `queue:${item.id}`,
          useAdminForSave: true,
          ownerId: sbUserId,
        });
        await consumeStream({ stream: sseStream });
      },
    });

    await response.text();
    if (streamFailure) throw new Error(streamFailure);

    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);

    logger.error("runQueuedChatTurn", "Stream consume failed", { err: message });

    await saveChat({
      chatId,
      activeStreamId: null,
      useAdminForSave: true,
      ownerId: sbUserId,
    }).catch(() => undefined);

    return { ok: false, error: message };
  }
}
