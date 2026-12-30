import type { ExaSearchResultSource } from "@/lib/exa/types";

import { FC, memo, ReactNode, useCallback, useRef, useState } from "react";
import { getToolOrDynamicToolName, isDataUIPart, isToolUIPart, UIMessage } from "ai";

import { AssistantMessageActions } from "./assistant-message-actions";
import { useMessageDissection } from "./dissection/dissection-context";
import { ChatMessageMarkdown } from "./chat-message-markdown";
import { ArcadiaHelpMessage } from "./arcadia-help-message";
import { ChatActivityTrail, ChatReasoningProse } from "./chat-activity-trail";
import { ConnectorActivityCard } from "./connector-activity-card";
import { ChatReasoning, ChatThinking, ChatSearching } from "./chat-loading";
import {
  FullChatHistoryToolResultCard,
  tryParseFullChatHistoryToolOutput,
} from "./full-chat-history-tool-result";
import {
  GetMoreChatHistoryToolResultCard,
  tryParseGetMoreChatHistoryToolOutput,
} from "./get-more-chat-history-tool-result";
import { MermaidToolAckCard, tryParseMermaidToolOutput } from "./mermaid-tool-ack-card";
import {
  MemorySearchToolResultCard,
  tryParseMemorySearchToolOutput,
} from "./memory-search-tool-result";
import { tryParseWebSearchToolOutput, WebSearchToolResultCard } from "./web-search-tool-result";
import { OrganicToolCallPresence } from "./organic-tool-call-presence";
import { ChatTurnRecovery } from "./chat-turn-recovery";
import { ToolResultInlineRow, ToolResultPinButton } from "./tool-result-inline";
import { UserMessageSurface } from "./user-message-surface";

import { ErgonTaskResult } from "@/components/ergon/ErgonTaskResult";
import { GenUIStreamingPart } from "@/components/chat/gen-ui/GenUIStreamingPart";
import { GrowToggle } from "@/components/chat/gen-ui/GrowToggle";
import { ResearchToolResult } from "@/components/chat/gen-ui/ResearchToolResult";
import { GenUIToolResult } from "@/components/chat/gen-ui/GenUIToolResult";
import { RestaurantCarousel } from "@/components/chat/gen-ui/blocks/restaurant-card/RestaurantCarousel";
import {
  planRestaurantCardRendering,
  tokensForRestaurantGrouping,
} from "@/components/chat/gen-ui/blocks/restaurant-card/group-restaurant-cards";
import { ErgonDocumentToolResult } from "@/components/chat/ergon-documents/ErgonDocumentToolResult";
import { KanbanInFlight } from "@/components/chat/kanban/KanbanInFlight";
import { KanbanToolResult } from "@/components/chat/kanban/KanbanToolResult";
import { MiseLoadingShell } from "@/components/chat/mise/MiseLoadingShell";
import { MiseToolResult } from "@/components/chat/mise/MiseToolResult";
import { useMessageActivity } from "@/hooks/use-message-activity";
import { ARCADIA_HELP_PREFIX } from "@/lib/arcadia/help-response";
import { inlineSubagentDispatch } from "@/lib/arcadia/multitask/inline-dispatches";
import { messagePartsToCopyMarkdown } from "@/lib/chat/message-copy-markdown";
import { readChatTurnStopReason } from "@/lib/chat/chat-turn-stop";
import { groupConnectorActivity } from "@/lib/chat/connector-activity-groups";
import { getLegacyToolInvocationPart } from "@/lib/chat/legacy-tool-part";
import { type ActivityDisclosure } from "@/lib/chat/activity-trail";
import { trailLiveHeadline, trailSummaryLabel } from "@/lib/chat/activity-trail-summary";
import {
  collectWebSearchSnapshotsFromParts,
  foldWebSearchResults,
  isClosedWebSearchResult,
} from "@/lib/chat/web-search-results-fold";
import { RENDER_GEN_UI_TOOL_NAME } from "@/lib/llm/gen-ui-tool";
import { KANBAN_BOARD_TOOL_NAME } from "@/lib/llm/kanban-tool";
import { MISE_PLAN_TOOL_NAME } from "@/lib/llm/mise-tool";
import { ERGON_DOCUMENT_TOOL_NAME } from "@/lib/schemas/ergon-documents";
import { MANAGE_TASKS_TOOL_NAME } from "@/lib/schemas/ergon-tasks";
import { SHOW_COMPOSER_LESSON_TOOL_NAME } from "@/lib/schemas/composer-lessons";
import { ComposerLessonCard } from "@/components/onboarding/lessons/composer-lesson-card";
import { peekKanbanCommandType } from "@/lib/schemas/kanban";
import { cn } from "@/lib/utils";
import { ChatAIActionEnum } from "@/types/ai";
import { MermaidToolDiagram } from "@/components/mermaid/mermaid-tool-diagram";
import { getMessageModelId, getModelDisplayName } from "@/lib/chat/message-model";

type ChatMessageProps = {
  message: UIMessage;
  /** Owning thread id; required for stateful gen-UI like the Ergon kanban board. */
  chatId?: string;
  isLastMessage?: boolean;
  /** Authoritative reply status when rendered inside a live thread. */
  isStreaming?: boolean;
  canRecover?: boolean;
  showModelBadge?: boolean;
  /** The orchestrator shows accepted dispatches in their own rows. */
  hideInlineDispatches?: boolean;
  /**
   * When true, omits the outer standalone bubble chrome/padding because the caller
   * (e.g. Rabbit Hole controller turn pair) already wraps the message.
   */
  embedded?: boolean;
  /**
   * When false, hide assistant action row (TTS / pin / copy).
   * Showcase pages pass false so signed-in viewers cannot trigger paid TTS.
   * @default true
   */
  showActions?: boolean;
  /** When true, show custom Arcadia help UI; when false, show markdown. Omitted for non-help messages. */
  isLatestArcadiaHelp?: boolean;
  aiActionPayload?: {
    action: ChatAIActionEnum;
    message?: string;
    sources?: ExaSearchResultSource[];
  };
};

export const ChatMessage = memo<ChatMessageProps>(function ChatMessage(props) {
  const {
    message,
    chatId,
    aiActionPayload,
    isLatestArcadiaHelp,
    showModelBadge,
    embedded = false,
    isLastMessage,
    showActions = true,
  } = props;

  switch (message.role) {
    case "assistant":
      return (
        <AIMessage
          key={message.id}
          aiActionPayload={aiActionPayload}
          canRecover={props.canRecover}
          chatId={chatId}
          embedded={embedded}
          isLastMessage={isLastMessage}
          hideInlineDispatches={props.hideInlineDispatches}
          isLatestArcadiaHelp={isLatestArcadiaHelp}
          isStreaming={props.isStreaming}
          message={message}
          showActions={showActions}
          showModelBadge={showModelBadge}
        />
      );
    case "user":
      return <UserMessage embedded={embedded} message={message} />;
    // Removing system message for now to accomodate Multiagent Heartbeats
    // case "system":
    //   return <SystemMessage message={message} />;
  }
});

ChatMessage.displayName = "ChatMessage";

/** The SDK clones every part on each streamed chunk, so finished output differs only by identity. */
function sameContent(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

const AIMessage: FC<ChatMessageProps> = ({
  message,
  chatId,
  aiActionPayload,
  canRecover = false,
  isLatestArcadiaHelp,
  isStreaming,
  showModelBadge,
  hideInlineDispatches,
  embedded = false,
  isLastMessage,
  showActions = true,
}) => {
  const [pinnedToolIds, setPinnedToolIds] = useState<Record<string, boolean>>({});
  const [openTrails, setOpenTrails] = useState<Record<string, boolean>>({});
  const dissection = useMessageDissection();

  const toggleToolPinned = useCallback((toolInvocationId: string) => {
    setPinnedToolIds((prev) => ({ ...prev, [toolInvocationId]: !prev[toolInvocationId] }));
  }, []);

  // Tool cards are memoized, so the props handed to finished ones must not change per chunk:
  // one callback per tool call, and values reused while their content is unchanged.
  const pinToggles = useRef(new Map<string, () => void>());
  const stableValues = useRef(new Map<string, unknown>());
  const pinToggle = (toolInvocationId: string): (() => void) => {
    let toggle = pinToggles.current.get(toolInvocationId);

    if (!toggle) {
      toggle = () => toggleToolPinned(toolInvocationId);
      pinToggles.current.set(toolInvocationId, toggle);
    }

    return toggle;
  };
  const stable = <T,>(key: string, value: T): T => {
    const previous = stableValues.current.get(key);

    if (previous !== undefined && sameContent(previous, value)) return previous as T;
    stableValues.current.set(key, value);

    return value;
  };

  const copyMarkdown = messagePartsToCopyMarkdown(message.parts);
  const text = copyMarkdown;
  const isArcadiaHelp = text.startsWith(ARCADIA_HELP_PREFIX);
  const showCustomArcadiaHelp =
    isArcadiaHelp && (isLatestArcadiaHelp === undefined || isLatestArcadiaHelp);

  const isActivelyStreaming =
    isStreaming ?? (Boolean(aiActionPayload) || messagePartsIndicateStreaming(message.parts));
  const modelLabel = showModelBadge ? getModelDisplayName(getMessageModelId(message)) : null;

  const webSearchFold = foldWebSearchResults(collectWebSearchSnapshotsFromParts(message.parts));
  const { disclosures, foldedIndices, liveTrailOwnsStatus } = useMessageActivity(
    message,
    isActivelyStreaming
  );
  const connectors = groupConnectorActivity(message.parts, !isActivelyStreaming);
  const stopPart = message.parts
    .filter(isDataUIPart)
    .find((part) => part.type === "data-turn-stop");
  const hasUnconfirmedAction =
    canRecover &&
    [...connectors.groupsByStartIndex.values()].some((group) =>
      group.some(({ status }) => status === "unconfirmed")
    );
  const stopReason =
    readChatTurnStopReason(stopPart?.data) ?? (hasUnconfirmedAction ? "interrupted" : undefined);
  const restaurantPlan = planRestaurantCardRendering(
    tokensForRestaurantGrouping(message.parts, {
      trailStartIndices: new Set(disclosures.keys()),
      foldedIndices,
    })
  );

  let arcadiaHelpRendered = false;

  const renderPart = (part: MessageParts[number], i: number): ReactNode => {
    switch (part.type) {
      case "reasoning":
        // Every reasoning part belongs to an activity trail.
        return null;

      case "text":
        if (showCustomArcadiaHelp) {
          if (arcadiaHelpRendered) return null;
          arcadiaHelpRendered = true;

          return <ArcadiaHelpMessage key={`${message.id}-${i}`} />;
        }

        return (
          <ChatMessageMarkdown key={`${message.id}-${i}`} content={part.text} id={message.id} />
        );

      default:
        // The SDK's tool-* check also matches historical tool-invocation parts.
        const legacyTool = getLegacyToolInvocationPart(part);

        if (isToolUIPart(part) && !legacyTool) {
          const toolName = getToolOrDynamicToolName(part);
          const toolCallId = part.toolCallId;

          // A dry run is the orchestrator sizing a brief, not an event; showing it read as a
          // second dispatch beside the real assignment row.
          if (isDryRunDispatch(toolName, part)) return null;
          if (hideInlineDispatches && inlineSubagentDispatch(part)) return null;

          if (toolName.startsWith("research_")) {
            if (part.state === "input-streaming" || part.state === "input-available") {
              return (
                <ChatThinking
                  key={`${message.id}-${i}-research-pending`}
                  text={toolInvocationInFlightLabel(toolName)}
                />
              );
            }
            if (part.state === "output-available" || part.state === "output-error") {
              return (
                <ResearchToolResult
                  key={`${message.id}-${i}-research-result`}
                  toolName={toolName}
                  output={
                    part.state === "output-available" ? part.output : { error: part.errorText }
                  }
                  threadId={chatId}
                />
              );
            }

            return null;
          }

          if (toolName === KANBAN_BOARD_TOOL_NAME) {
            if (part.state === "input-streaming" || part.state === "input-available") {
              const commandType = peekKanbanCommandType(
                "input" in part && part.input && typeof part.input === "object"
                  ? (part.input as { command?: unknown }).command
                  : undefined
              );
              const showFullShell =
                commandType === "INITIATE_KANBAN" || commandType === "SHOW_VIEW";

              return (
                <KanbanInFlight
                  key={`${message.id}-${i}-kanban-stream`}
                  input={"input" in part ? part.input : undefined}
                  showFullShell={showFullShell}
                  thinkingLabel={toolInvocationInFlightLabel(toolName)}
                  threadId={chatId ?? message.id}
                />
              );
            }
            if (part.state === "output-available") {
              return (
                <KanbanToolResult
                  key={`${message.id}-${i}-kanban-result`}
                  output={part.output}
                  threadId={chatId ?? message.id}
                />
              );
            }

            return null;
          }

          if (toolName === MANAGE_TASKS_TOOL_NAME) {
            if (part.state === "output-available") {
              return (
                <ErgonTaskResult key={`${message.id}-${i}-ergon-tasks`} output={part.output} />
              );
            }

            return null;
          }

          if (toolName === ERGON_DOCUMENT_TOOL_NAME) {
            if (part.state === "input-streaming" || part.state === "input-available") {
              return (
                <div
                  key={`${message.id}-${i}-ergon-doc-stream`}
                  className="not-prose rounded-lg border border-border/40 bg-background-tertiary/20 px-3 py-2"
                >
                  <ChatThinking text={toolInvocationInFlightLabel(toolName)} />
                </div>
              );
            }
            if (part.state === "output-available" || part.state === "output-error") {
              if (part.state === "output-error") {
                return (
                  <ErgonDocumentToolResult
                    key={`${message.id}-${i}-ergon-doc-error`}
                    isActive={isLastMessage === true}
                    output={{
                      kind: "ergon-document",
                      action: "error",
                      error: part.errorText,
                    }}
                  />
                );
              }

              return (
                <ErgonDocumentToolResult
                  key={`${message.id}-${i}-ergon-doc-result`}
                  isActive={isLastMessage === true}
                  output={part.output}
                />
              );
            }

            return null;
          }

          if (toolName === SHOW_COMPOSER_LESSON_TOOL_NAME) {
            if (part.state === "output-available") {
              return (
                <ComposerLessonCard
                  key={`${message.id}-${i}-composer-lesson`}
                  output={part.output}
                />
              );
            }

            return null;
          }

          if (toolName === MISE_PLAN_TOOL_NAME) {
            if (part.state === "input-streaming" || part.state === "input-available") {
              return <MiseLoadingShell key={`${message.id}-${i}-mise-stream`} />;
            }
            if (part.state === "output-available") {
              return (
                <MiseToolResult
                  key={`${message.id}-${i}-mise-result`}
                  output={part.output}
                  threadId={chatId ?? message.id}
                />
              );
            }

            return null;
          }

          if (toolName === "gather_restaurant") {
            if (part.state === "input-streaming" || part.state === "input-available") {
              return (
                <OrganicToolCallPresence
                  key={`${message.id}-${i}-gather-restaurant-active`}
                  inFlightLabel={toolInvocationInFlightLabel(toolName)}
                  input={"input" in part ? part.input : undefined}
                  state="in-flight"
                  toolName={toolName}
                />
              );
            }

            // Prefetch only — restaurant-card UI comes from render_gen_ui.
            return null;
          }

          if (toolName === RENDER_GEN_UI_TOOL_NAME) {
            if (part.state === "input-streaming" || part.state === "input-available") {
              return (
                <GenUIStreamingPart
                  key={`${message.id}-${i}-gen-ui-stream`}
                  input={"input" in part ? part.input : undefined}
                />
              );
            }
            if (part.state === "output-available") {
              return (
                <GenUIToolResult
                  key={`${message.id}-${i}-gen-ui-result`}
                  messageId={message.id}
                  output={part.output}
                  partIndex={i}
                  toolCallId={part.toolCallId}
                />
              );
            }
            if (part.state === "output-error") {
              return (
                <GenUIToolResult
                  key={`${message.id}-${i}-gen-ui-error`}
                  messageId={message.id}
                  output={part.errorText}
                  partIndex={i}
                />
              );
            }

            return null;
          }

          if (toolName.toLowerCase() === "make_mermaid_diagram") {
            if (part.state === "input-streaming" || part.state === "input-available") {
              return (
                <OrganicToolCallPresence
                  key={`${message.id}-${i}-mermaid-active`}
                  inFlightLabel={toolInvocationInFlightLabel(toolName)}
                  input={"input" in part ? part.input : undefined}
                  state="in-flight"
                  toolName={toolName}
                />
              );
            }

            if (part.state === "output-available" || part.state === "output-error") {
              const displayBody = part.state === "output-error" ? part.errorText : part.output;
              const parsed = stable(
                `${toolCallId}:parsed`,
                tryParseMermaidToolOutput(displayBody) ?? {
                  kind: "error" as const,
                  message: "Unexpected tool output.",
                }
              );

              return (
                <div key={`${message.id}-${i}-mermaid-result`} className="not-prose">
                  <MermaidToolAckCard
                    isPinned={pinnedToolIds[toolCallId] === true}
                    parsed={parsed}
                    onTogglePin={pinToggle(toolCallId)}
                  />
                  {part.state === "output-available" && parsed.kind === "ok" ? (
                    <MermaidToolDiagram
                      output={stable(`${toolCallId}:diagram`, part.output)}
                      toolCallId={toolCallId}
                    />
                  ) : null}
                </div>
              );
            }

            return null;
          }

          if (toolName.toLowerCase() === "web_search") {
            if (part.state === "input-streaming" || part.state === "input-available") {
              return (
                <OrganicToolCallPresence
                  key={`${message.id}-${i}-tool-active`}
                  inFlightLabel={toolInvocationInFlightLabel(toolName)}
                  input={"input" in part ? part.input : undefined}
                  state="in-flight"
                  toolName={toolName}
                />
              );
            }

            if (part.state === "output-available" || part.state === "output-error") {
              if (isClosedWebSearchResult(webSearchFold, toolCallId)) {
                return null;
              }

              const parsedOutput =
                webSearchFold.anchorToolCallId === toolCallId && webSearchFold.combined
                  ? webSearchFold.combined
                  : tryParseWebSearchToolOutput(
                      part.state === "output-error" ? part.errorText : part.output
                    );
              const parsed = parsedOutput && stable(`${toolCallId}:parsed`, parsedOutput);

              if (parsed) {
                return (
                  <WebSearchToolResultCard
                    key={`${message.id}-${i}-tool-result`}
                    isPinned={pinnedToolIds[toolCallId] === true}
                    parsed={parsed}
                    onTogglePin={pinToggle(toolCallId)}
                  />
                );
              }

              return (
                <ArcadiaToolResultCard
                  key={`${message.id}-${i}-tool-result`}
                  displayBody={stable(
                    `${toolCallId}:body`,
                    part.state === "output-error" ? part.errorText : part.output
                  )}
                  input={stable(`${toolCallId}:input`, "input" in part ? part.input : undefined)}
                  isError={part.state === "output-error"}
                  isPinned={pinnedToolIds[toolCallId] === true}
                  toolName={toolName}
                  onTogglePin={pinToggle(toolCallId)}
                />
              );
            }

            return null;
          }

          if (part.state === "input-streaming" || part.state === "input-available") {
            return (
              <OrganicToolCallPresence
                key={`${message.id}-${i}-tool-active`}
                inFlightLabel={toolInvocationInFlightLabel(toolName)}
                input={"input" in part ? part.input : undefined}
                state="in-flight"
                toolName={toolName}
              />
            );
          }
          if (part.state === "output-available") {
            return (
              <ArcadiaToolResultCard
                key={`${message.id}-${i}-tool-result`}
                displayBody={stable(`${toolCallId}:body`, part.output)}
                input={stable(`${toolCallId}:input`, "input" in part ? part.input : undefined)}
                isPinned={pinnedToolIds[toolCallId] === true}
                toolName={toolName}
                onTogglePin={pinToggle(toolCallId)}
              />
            );
          }
          if (part.state === "output-error") {
            return (
              <ArcadiaToolResultCard
                key={`${message.id}-${i}-tool-result`}
                displayBody={part.errorText}
                input={stable(`${toolCallId}:input`, "input" in part ? part.input : undefined)}
                isError
                isPinned={pinnedToolIds[toolCallId] === true}
                toolName={toolName}
                onTogglePin={pinToggle(toolCallId)}
              />
            );
          }

          return null;
        }
        if (legacyTool) {
          const tp = legacyTool;

          if (tp.state === "partial-call" || tp.state === "call") {
            return (
              <OrganicToolCallPresence
                key={`${message.id}-${i}-tool-active`}
                inFlightLabel={toolInvocationInFlightLabel(tp.toolName)}
                input={tp.args}
                state="in-flight"
                toolName={tp.toolName}
              />
            );
          }
          if (tp.state === "result" || tp.state === "output-error") {
            if (tp.toolName === "gather_restaurant") {
              return null;
            }

            if (tp.toolName.toLowerCase() === "web_search") {
              if (isClosedWebSearchResult(webSearchFold, tp.toolInvocationId)) {
                return null;
              }

              const displayBody = tp.state === "output-error" ? tp.errorText : tp.result;
              const parsedOutput =
                webSearchFold.anchorToolCallId === tp.toolInvocationId && webSearchFold.combined
                  ? webSearchFold.combined
                  : tryParseWebSearchToolOutput(displayBody);
              const parsed = parsedOutput && stable(`${tp.toolInvocationId}:parsed`, parsedOutput);

              if (parsed) {
                return (
                  <WebSearchToolResultCard
                    key={`${message.id}-${i}-tool-result`}
                    isPinned={pinnedToolIds[tp.toolInvocationId] === true}
                    parsed={parsed}
                    onTogglePin={pinToggle(tp.toolInvocationId)}
                  />
                );
              }
            }

            return (
              <ArcadiaToolResultCard
                key={`${message.id}-${i}-tool-result`}
                displayBody={stable(
                  `${tp.toolInvocationId}:body`,
                  tp.state === "output-error" ? tp.errorText : tp.result
                )}
                input={stable(`${tp.toolInvocationId}:input`, tp.args)}
                isError={tp.state === "output-error"}
                isPinned={pinnedToolIds[tp.toolInvocationId] === true}
                toolName={tp.toolName}
                onTogglePin={pinToggle(tp.toolInvocationId)}
              />
            );
          }
        }

        return null;
    }
  };

  const renderTrail = (trail: ActivityDisclosure): ReactNode => {
    const id = trail.hasReasoning
      ? `${message.id}-thought`
      : `${message.id}-trail-${trail.startIndex}`;
    const memberToolIds = trail.memberIndices
      .map((index) => toolPartCallId(message.parts[index]))
      .filter((id): id is string => id !== null);
    // A pinned result keeps its trail open; collapsing the trail releases those pins.
    const open = openTrails[id] === true || memberToolIds.some((id) => pinnedToolIds[id]);
    const hasContent = trail.steps.some((step) => step.kind === "tool" || step.text);

    return (
      <ChatActivityTrail
        key={id}
        hasContent={hasContent}
        headline={trailLiveHeadline(trail, toolInvocationInFlightLabel)}
        id={id}
        isLive={trail.isLive}
        open={open}
        summary={trailSummaryLabel(message.parts, trail, trail.durationMs)}
        onOpenChange={(next) => {
          if (!next) {
            setPinnedToolIds((prev) => {
              const released = { ...prev };

              memberToolIds.forEach((id) => delete released[id]);

              return released;
            });
          }
          setOpenTrails((prev) => ({ ...prev, [id]: next }));
        }}
      >
        {trail.steps.map((step) =>
          step.kind === "reasoning" ? (
            step.text ? (
              <ChatReasoningProse
                key={`${message.id}-${step.partIndex}`}
                animate={step.isStreaming && open}
                text={step.text}
              />
            ) : null
          ) : (
            renderPart(message.parts[step.partIndex], step.partIndex)
          )
        )}
      </ChatActivityTrail>
    );
  };

  return (
    <div
      className={cn("group/ai-message flex flex-col gap-2 rounded-lg", embedded ? "p-0" : "p-4")}
      data-dissect-origin={message.id}
    >
      {modelLabel ? (
        <div className="not-prose mb-1 flex justify-start">
          <span className="rounded-full border border-border/50 bg-background-tertiary/35 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
            LLM · {modelLabel}
          </span>
        </div>
      ) : null}
      <div className="ai-message space-y-2 text-foreground max-w-full prose dark:prose-invert">
        {message.parts.map((part, i) => {
          const trail = disclosures.get(i);

          if (trail) return renderTrail(trail);
          if (foldedIndices.has(i)) return null;

          const connectorGroup = connectors.groupsByStartIndex.get(i);

          if (connectorGroup) {
            const { callId } = connectorGroup[0];
            const isPinned = pinnedToolIds[callId] === true;
            const canPin = connectorGroup.some(
              ({ status }) => status === "done" || status === "failed"
            );

            return (
              <ToolResultInlineRow
                key={callId}
                isPinned={isPinned}
                pin={
                  canPin ? (
                    <ToolResultPinButton
                      isPinned={isPinned}
                      quiet
                      onTogglePin={pinToggle(callId)}
                    />
                  ) : null
                }
              >
                <ConnectorActivityCard entries={connectorGroup} />
              </ToolResultInlineRow>
            );
          }
          if (connectors.foldedIndices.has(i)) return null;

          const carousel = restaurantPlan.carouselsByStartIndex.get(i);

          if (carousel) {
            return (
              <RestaurantCarousel
                key={`${message.id}-${i}-restaurant-carousel`}
                blocks={carousel.blocks}
              />
            );
          }
          if (restaurantPlan.carouselPartIndices.has(i)) return null;

          return renderPart(part, i);
        })}

        {stopReason && <ChatTurnRecovery reason={stopReason} canRecover={canRecover} />}

        {aiActionPayload &&
          !stopReason &&
          !liveTrailOwnsStatus &&
          shouldShowTailAiAction(aiActionPayload, message.parts) && (
            <ChatAIAction aiActionPayload={aiActionPayload} />
          )}
      </div>
      {showActions && !isActivelyStreaming && (
        <AssistantMessageActions
          showPinAndCopy={!showCustomArcadiaHelp}
          text={text}
          onDissect={dissection && !embedded ? () => dissection.open(message.id) : undefined}
          onDissectIntent={dissection ? () => dissection.prefetch(message) : undefined}
        />
      )}
    </div>
  );
};

type MessageParts = UIMessage["parts"];

function toolPartCallId(part: MessageParts[number]): string | null {
  return (
    getLegacyToolInvocationPart(part)?.toolInvocationId ??
    (isToolUIPart(part) ? part.toolCallId : null)
  );
}

function messagePartsIndicateStreaming(parts: MessageParts): boolean {
  for (const part of parts) {
    if (part.type === "reasoning" && part.state === "streaming") return true;
    if (part.type === "text" && part.state === "streaming") return true;
    if (isToolUIPart(part)) {
      if (part.state === "input-streaming" || part.state === "input-available") return true;
      continue;
    }

    const legacy = getLegacyToolInvocationPart(part);

    if (legacy?.state === "partial-call" || legacy?.state === "call") return true;
  }

  return false;
}

function partListHasStreamingReasoning(parts: MessageParts): boolean {
  return parts.some((part) => part.type === "reasoning" && part.state === "streaming");
}

/** True when the message already has inline tool UI (loading or result). */
function partListHasToolUIPart(parts: MessageParts): boolean {
  return parts.some((part) => isToolUIPart(part) || getLegacyToolInvocationPart(part) !== null);
}

function partListHasMemorySearchToolPart(parts: MessageParts): boolean {
  const names = new Set(["search_memories", "memory_search"]);

  return parts.some((part) => {
    if (isToolUIPart(part)) {
      return names.has(getToolOrDynamicToolName(part).toLowerCase());
    }

    const legacy = getLegacyToolInvocationPart(part);

    return legacy !== null && names.has(legacy.toolName.toLowerCase());
  });
}

function partListHasInFlightWebSearch(parts: MessageParts): boolean {
  return parts.some((part) => {
    if (isToolUIPart(part)) {
      const inFlight = part.state === "input-streaming" || part.state === "input-available";

      return inFlight && getToolOrDynamicToolName(part).toLowerCase() === "web_search";
    }

    const legacy = getLegacyToolInvocationPart(part);

    return (
      legacy !== null &&
      (legacy.state === "partial-call" || legacy.state === "call") &&
      legacy.toolName.toLowerCase() === "web_search"
    );
  });
}

function shouldShowTailAiAction(
  payload: NonNullable<ChatMessageProps["aiActionPayload"]>,
  parts: MessageParts
): boolean {
  switch (payload.action) {
    case ChatAIActionEnum.Processing:
      // Inline reasoning/tool/text parts own loading UI once the stream starts.
      return !messagePartsIndicateStreaming(parts);
    case ChatAIActionEnum.Search:
      if (
        partListHasInFlightWebSearch(parts) &&
        (!payload.sources || payload.sources.length === 0)
      ) {
        return false;
      }

      return true;
    case ChatAIActionEnum.Memory:
      // Inline memory-search tool parts own loading/result UI.
      return !partListHasMemorySearchToolPart(parts);
    case ChatAIActionEnum.Tool:
      // Inline tool parts own loading/result UI; tail shimmer only covers the gap before parts arrive.
      return !partListHasToolUIPart(parts);
    case ChatAIActionEnum.Reasoning:
      return !partListHasStreamingReasoning(parts);
    case ChatAIActionEnum.Errored:
      return false;
    default:
      return true;
  }
}

const KNOWN_TOOL_IN_FLIGHT_LABELS: Record<string, string> = {
  ergon_document: "Writing document…",
  render_gen_ui: "Structuring response…",
  research_capabilities: "Checking research access…",
  research_search: "Finding research sources…",
  research_read: "Reading sources…",
  research_scrape: "Capturing source material…",
  research_map: "Exploring site pages…",
  research_crawl: "Collecting site pages…",
  research_parse_document: "Reading document pages…",
  research_source: "Reading captured text…",
  research_record_claim: "Linking findings to evidence…",
  research_audit: "Reviewing evidence…",
  research_publish: "Preparing research report…",
  gather_restaurant: "Looking up restaurant…",
  kanban_board: "Updating board…",
  manage_tasks: "Updating tasks…",
  mise_plan: "Updating plan…",
  fetch_recipe: "Reading recipe…",
  github_repo_overview: "Reading repository…",
  github_recent_commits: "Reading commits…",
  github_pull_requests: "Reading pull requests…",
  github_pr_status: "Checking pull requests…",
  github_read_file: "Reading file…",
  make_mermaid_diagram: "Creating diagram...",
  search_memories: "Searching memories...",
  memory_search: "Searching memories...",
  web_search: "Searching the web...",
  get_full_chat_history: "Getting full chat history...",
  get_more_chat_history: "Getting more chat history...",
  get_messages_from_date: "Getting chat history for that date...",
  read_subagent_thread: "Reading a subagent's thread...",
  worktable: "Updating the worktable...",
  dispatch_subagent: "Briefing a subagent...",
  generate_rabbit_hole_node: "Branching rabbit hole node…",
  propose_rabbit_hole_node: "Branching rabbit hole node…",
  create_rabbit_hole_node: "Branching rabbit hole node…",
  navigate_rabbit_hole_node: "Navigating branch…",
  search_rabbit_hole_context: "Reading rabbit hole graph…",
  read_rabbit_hole_node: "Reading rabbit hole graph…",
  list_rabbit_holes: "Browsing rabbit holes…",
  search_rabbit_holes: "Searching rabbit holes…",
  get_rabbit_hole: "Reading a rabbit hole…",
  get_rabbit_hole_node: "Reading a rabbit hole node…",
  get_rabbit_hole_node_section: "Reading a rabbit hole section…",
  create_rabbit_hole: "Starting a rabbit hole…",
};

function toolInvocationInFlightLabel(toolName: string): string {
  const key = toolName.toLowerCase();

  if (KNOWN_TOOL_IN_FLIGHT_LABELS[key]) return KNOWN_TOOL_IN_FLIGHT_LABELS[key];
  const readable = toolName.replace(/_/g, " ").replace(/-/g, " ").trim();

  if (readable.length > 0) {
    return `${readable[0].toUpperCase()}${readable.slice(1)}...`;
  }

  return "Using a tool...";
}

/** Generic collapsible tool output (JSON / Mermaid); specialized tools use dedicated cards. */
export const ArcadiaToolResultCard = memo(function ArcadiaToolResultCard({
  toolName,
  displayBody,
  input,
  isError = false,
  isPinned,
  onTogglePin,
}: {
  toolName: string;
  displayBody: unknown;
  input?: unknown;
  isError?: boolean;
  isPinned: boolean;
  onTogglePin: () => void;
}) {
  if (toolName.toLowerCase() === "web_search") {
    const parsed = tryParseWebSearchToolOutput(displayBody);

    if (parsed !== null) {
      return (
        <WebSearchToolResultCard isPinned={isPinned} parsed={parsed} onTogglePin={onTogglePin} />
      );
    }
  }

  if (toolName.toLowerCase() === "get_full_chat_history") {
    const parsed = tryParseFullChatHistoryToolOutput(displayBody);

    if (parsed !== null) {
      return (
        <FullChatHistoryToolResultCard
          isPinned={isPinned}
          parsed={parsed}
          onTogglePin={onTogglePin}
        />
      );
    }
  }

  if (toolName.toLowerCase() === "get_more_chat_history") {
    const parsed = tryParseGetMoreChatHistoryToolOutput(displayBody);

    if (parsed !== null) {
      return <GetMoreChatHistoryToolResultCard parsed={parsed} />;
    }
  }

  if (toolName.toLowerCase() === "search_memories") {
    const parsed = tryParseMemorySearchToolOutput(displayBody);

    if (parsed !== null) {
      return (
        <MemorySearchToolResultCard isPinned={isPinned} parsed={parsed} onTogglePin={onTogglePin} />
      );
    }
  }

  if (toolName.toLowerCase() === "make_mermaid_diagram") {
    const parsed = tryParseMermaidToolOutput(displayBody) ?? {
      kind: "error" as const,
      message: "Unexpected tool output.",
    };

    return <MermaidToolAckCard isPinned={isPinned} parsed={parsed} onTogglePin={onTogglePin} />;
  }

  return (
    <OrganicToolCallPresence
      input={input}
      isPinned={isPinned}
      output={displayBody}
      state={isError ? "error" : "complete"}
      toolName={toolName}
      onTogglePin={onTogglePin}
    />
  );
});

ArcadiaToolResultCard.displayName = "ArcadiaToolResultCard";

const COLLAPSED_LINES = 6;
const COLLAPSED_CHAR_THRESHOLD = 500;

function isLongUserMessage(text: string): boolean {
  return (
    text.length > COLLAPSED_CHAR_THRESHOLD ||
    text.split("\n", COLLAPSED_LINES + 1).length > COLLAPSED_LINES
  );
}

const UserMessage: FC<ChatMessageProps> = ({ message, embedded = false }) => {
  const [expanded, setExpanded] = useState(false);
  const text = message.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
  const long = isLongUserMessage(text);
  const collapsed = long && !expanded;

  const innerContent = (
    <>
      <div className={cn(collapsed && "user-message-faded line-clamp-6")}>
        {message.parts.map((part, i) => {
          switch (part.type) {
            case "text":
              return (
                <ChatMessageMarkdown
                  key={`${message.id}-${i}`}
                  content={part.text}
                  id={message.id}
                  maxBlocks={collapsed ? COLLAPSED_LINES : undefined}
                />
              );
          }
        })}
      </div>
      {long && (
        <GrowToggle
          className="user-message-more hover:text-foreground"
          expanded={expanded}
          label="Show more"
          rolling
          onToggle={() => setExpanded((e) => !e)}
        />
      )}
    </>
  );

  if (embedded) {
    return <div className="min-w-0 text-foreground">{innerContent}</div>;
  }

  return (
    <UserMessageSurface
      className="mb-4 w-fit max-w-4/5 place-self-end text-foreground"
      surfaceClassName="p-4"
    >
      {innerContent}
    </UserMessageSurface>
  );
};

const SystemMessage: FC<ChatMessageProps> = ({ message }) => {
  return (
    <div className="rounded-lg p-4 mb-4 bg-background-tertiary text-foreground">
      {message.parts.map((part, i) => {
        switch (part.type) {
          case "text":
            return <div key={`${message.id}-${i}`}>{part.text}</div>;
        }
      })}
    </div>
  );
};

type ChatAIActionProps = {
  aiActionPayload?: {
    action: ChatAIActionEnum;
    message?: string;
    sources?: ExaSearchResultSource[];
  };
};

/** Human-readable label for generic "Using tool: …" chunks from the API. */
function toolActionDisplayText(message: string | undefined): string {
  const trimmed = message?.trim();

  if (!trimmed) return "Using a tool...";

  const usingToolMatch = trimmed.match(/^Using tool:\s*([a-z0-9_]+)$/i);

  if (usingToolMatch?.[1]) {
    const toolName = usingToolMatch[1].toLowerCase();
    const knownLabels: Record<string, string> = {
      make_mermaid_diagram: "Creating diagram...",
      search_memories: "Searching memories...",
      web_search: "Searching the web...",
      get_full_chat_history: "Getting full chat history...",
      get_more_chat_history: "Getting more chat history...",
      get_messages_from_date: "Getting chat history for that date...",
      github_repo_overview: "Reading repository…",
      github_recent_commits: "Reading commits…",
      github_pull_requests: "Reading pull requests…",
      github_pr_status: "Checking pull requests…",
      github_read_file: "Reading file…",
    };

    if (knownLabels[toolName]) {
      return knownLabels[toolName];
    }

    const readableToolName = toolName.replace(/_/g, " ").trim();

    if (readableToolName.length > 0) {
      return `${readableToolName[0].toUpperCase()}${readableToolName.slice(1)}...`;
    }
  }

  return trimmed;
}

/** Ephemeral “tail” UI driven by `data-aiAction` (processing, search sources, memory, tool label, etc.). */
export const ChatAIAction: FC<ChatAIActionProps> = ({ aiActionPayload }) => {
  return (
    <div className="rounded-lg p-4 mb-4 text-foreground">
      {(() => {
        switch (aiActionPayload?.action) {
          case "reasoning":
            return <ChatReasoning />;
          case "processing":
            return <ChatThinking text={aiActionPayload?.message ?? "Processing..."} />;
          case "search":
            return <ChatSearching sources={aiActionPayload?.sources} text="Searching the web..." />;
          case "memory":
            return (
              <ChatThinking text={aiActionPayload?.message?.trim() || "Searching memories..."} />
            );
          case "tool":
            return <ChatThinking text={toolActionDisplayText(aiActionPayload?.message)} />;
          default:
            return <ChatThinking />;
        }
      })()}
    </div>
  );
};

function isDryRunDispatch(toolName: string, part: UIMessage["parts"][number]): boolean {
  if (toolName !== "dispatch_subagent" || !("output" in part)) return false;
  const output = part.output;

  return (
    output != null && typeof output === "object" && "dryRun" in output && output.dryRun === true
  );
}
