"use client";

import type { ExaSearchResultSource } from "@/lib/exa/types";
import type { ThreadCompactionNotice as CompactionNotice } from "@/hooks/use-arcadia-compact";
import type { ChatStatus, UIMessage } from "ai";
import type { ChatTurnNotice as TurnNotice } from "@/lib/chat/turn-notice";

import { FC, Fragment, useEffect, useId, useRef } from "react";
import { isDataUIPart } from "ai";
import { useStickToBottomContext } from "use-stick-to-bottom";

import { ConversationContent } from "../third-party/ai-elements/conversation";

import { ChatAIAction, ChatMessage } from "./chat-message";
import { ChatTurnNotice } from "./chat-turn-notice";
import { EarlierMessages, type EarlierMessagesProps } from "./earlier-messages";
import { useChoiceReceiptMessageIds } from "./gen-ui/choice-context";
import {
  ActiveSubagentStrip,
  InlineSubagentActivity,
  revealSubagentActivity,
} from "./subagent-activity";
import { threadLayout } from "./thread-layout";
import { ThreadCompactionNotice } from "./thread-compaction-notice";

import { useArcadiaMultitaskOptional } from "@/app/sandbox/arcadia/_components/multitask-context";
import {
  inlineSubagentDispatch,
  liveAgentForDispatch,
} from "@/lib/arcadia/multitask/inline-dispatches";
import { PersonaHeardMark } from "@/components/personas/persona-heard-mark";
import { ChatEmptyStateGuide } from "@/components/onboarding/chat-empty-state-guide";
import { ARCADIA_HELP_LATEST_ONLY, isArcadiaHelpMessage } from "@/lib/arcadia/help-response";
import { resolveThreadLiveAiAction } from "@/lib/chat/optimistic-ai-action";
import { ChatAIActionEnum } from "@/types/ai";
import { cn } from "@/lib/utils";
import { getAssistantModelSummary } from "@/lib/chat/message-model";

/** Bottom padding to reserve when memory (ephemeral cards) can appear. Use same value always to avoid layout shift. */
export const MEMORY_PANEL_RESERVE_PADDING = "pb-40";

type ChatThreadProps = {
  messages: UIMessage[];
  history?: EarlierMessagesProps;
  /** An opened thread hands positioning to the follower as soon as the page hydrates. */
  openAtLatest?: boolean;
  /** Owning thread id; forwarded to messages for stateful gen-UI (Ergon kanban). */
  chatId?: string;
  /** Only an authenticated chat host can offer the lab handoff. */
  canCapture?: boolean;
  variant?: "default" | "compact";
  className?: string;
  /** Extra class for the scrollable content (e.g. bottom padding when memory panel can overlay). */
  contentClassName?: string;
  /** useChat status — drives the on-device receipt before stream bytes arrive. */
  status?: ChatStatus;
  /** Shown in place of the live tail when a reply is no longer being followed. */
  turnNotice?: TurnNotice | null;
  /**
   * Forwarded to ChatMessage. Showcase pages pass false to hide paid TTS actions.
   * @default true
   */
  showActions?: boolean;
  aiActionPayload?: {
    action: ChatAIActionEnum;
    message?: string;
    sources?: ExaSearchResultSource[];
  };
  /** When set and there are no messages, replaces the default empty state (e.g. Noesis starters). */
  renderEmptyState?: () => React.ReactNode;
  /** Unified persona: user messages it heard and chose not to answer, by message id. */
  heardMarks?: Readonly<Record<string, { label: string; pulseKey: number | null }>>;
  /** Progress or result of `/compact`, under the message it was asked after. */
  compactionNotice?: CompactionNotice;
};

/** Keep the original message for memoization and for the timing boundary at each dispatch. */
function hasRowContent(message: UIMessage, hideInlineDispatches: boolean): boolean {
  return message.parts.some(
    (part) => part.type !== "step-start" && !(hideInlineDispatches && inlineSubagentDispatch(part))
  );
}

// A link from Strata opens the original reply. The follower normally positions a
// hydrated thread at its end, after the browser's own fragment navigation.
function LinkedReply({ messages }: { messages: UIMessage[] }) {
  const { scrollRef, stopScroll } = useStickToBottomContext();
  const positioned = useRef(false);

  useEffect(() => {
    if (positioned.current || !location.hash.startsWith("#message-")) return;
    const message = messages.find(
      ({ id }) => location.hash === `#message-${encodeURIComponent(id)}`
    );
    if (!message) return;
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(`message-${message.id}`);
      if (!target || !scrollRef.current?.contains(target)) return;
      stopScroll();
      target.scrollIntoView({ block: "center", behavior: "instant" });
      positioned.current = true;
    });

    return () => cancelAnimationFrame(frame);
  }, [messages, scrollRef, stopScroll]);

  return null;
}

export const ChatThread: FC<ChatThreadProps> = ({
  messages,
  history,
  openAtLatest = Boolean(history),
  chatId,
  canCapture = false,
  className,
  contentClassName,
  status,
  turnNotice,
  showActions = true,
  aiActionPayload,
  renderEmptyState,
  heardMarks,
  compactionNotice,
}) => {
  const activityId = useId();
  const multitask = useArcadiaMultitaskOptional();
  const choiceReceiptMessageIds = useChoiceReceiptMessageIds();
  const agents =
    multitask && chatId === multitask.orchestratorThreadId && !multitask.viewingSubagentId
      ? multitask.agents
      : null;
  const stopControls =
    agents && multitask
      ? {
          orchestratorThreadId: multitask.orchestratorThreadId,
          refreshBoard: multitask.refreshBoard,
        }
      : undefined;
  const dispatchesByMessage = new Map(
    messages.map((message) => [
      message.id,
      agents && message.role === "assistant"
        ? message.parts.flatMap((part) => {
            const dispatch = inlineSubagentDispatch(part);

            return dispatch ? [dispatch] : [];
          })
        : [],
    ])
  );
  const dispatches = [...dispatchesByMessage.values()].flat();
  const rowId = (key: string) => `${activityId}-subagent-${key}`;
  // Older/direct assignments may have no retained dispatch tool in the parent conversation.
  const unplacedAgents = (agents ?? []).filter(
    (agent) =>
      (agent.threadId || agent.status === "working" || agent.status === "blocked") &&
      !dispatches.some(
        (dispatch) => dispatch.agentId === agent.id && dispatch.goalId === agent.latestGoalId
      )
  );
  const lastMessageIndex = messages.length - 1;
  const lastMessage = messages[lastMessageIndex];
  const lastAssistantIndex = messages.findLastIndex(
    (message) =>
      message.role === "assistant" &&
      message.parts.some((part) => {
        if (part.type === "text" || part.type === "reasoning") return Boolean(part.text.trim());
        if (isDataUIPart(part)) return part.type === "data-turn-stop";

        return part.type !== "step-start";
      })
  );
  const liveAiAction = resolveThreadLiveAiAction({
    lastMessageRole: lastMessage?.role,
    lastMessageHasContent: lastMessage
      ? hasRowContent(lastMessage, Boolean(dispatchesByMessage.get(lastMessage.id)?.length))
      : false,
    status,
    aiActionPayload,
  });
  const modelSummary = getAssistantModelSummary(messages);
  const noticeAnchor = messages.findIndex(
    (message) => message.id === compactionNotice?.afterMessageId
  );
  const noticeIndex = noticeAnchor === -1 ? lastMessageIndex : noticeAnchor;
  // A finished compaction marks its place in the thread; "nothing to do" goes once it moves on.
  const compactionRow =
    compactionNotice && (compactionNotice.state !== "note" || noticeIndex === lastMessageIndex) ? (
      <ThreadCompactionNotice notice={compactionNotice} />
    ) : null;

  const lastArcadiaHelpMessageId =
    ARCADIA_HELP_LATEST_ONLY &&
    (() => {
      for (let i = messages.length - 1; i >= 0; i--) {
        if (isArcadiaHelpMessage(messages[i])) return messages[i].id ?? null;
      }

      return null;
    })();

  return (
    <>
      {agents && (
        <ActiveSubagentStrip
          agents={agents}
          stopControls={stopControls}
          onReveal={(agent) => {
            const dispatch = dispatches.find(
              (item) => item.agentId === agent.id && item.goalId === agent.latestGoalId
            );

            revealSubagentActivity(rowId(dispatch ? dispatch.goalId : `current-${agent.id}`));
          }}
        />
      )}
      <ConversationContent
        className={cn(
          "flex w-full flex-col px-4 pb-4 pt-8",
          renderEmptyState && messages.length === 0
            ? "min-h-0 flex-1 justify-center pt-4 pb-2"
            : "pb-12 pt-16",
          contentClassName,
          className
        )}
        initialBottomKey={openAtLatest ? (history?.threadId ?? chatId) : undefined}
        scrollClassName="min-h-0 flex-1 touch-manipulation w-full min-w-0 [scrollbar-gutter:stable]! overflow-x-hidden"
      >
        <div
          className={cn(
            threadLayout.column,
            // Dock clearance belongs to the scroll container. Keep it out of message styles.
            "[--arcadia-composer-height:initial]",
            renderEmptyState && messages.length === 0 ? "gap-0" : "gap-8"
          )}
        >
          {canCapture && chatId && <LinkedReply key={chatId} messages={messages} />}
          {modelSummary.shouldUseThreadBadge && modelSummary.label ? (
            <div className="flex justify-end -mb-3">
              <span className="rounded-full border border-border/50 bg-background-tertiary/35 px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                LLM · {modelSummary.label}
              </span>
            </div>
          ) : null}
          {history && <EarlierMessages key={history.threadId} {...history} />}
          {messages.length === 0 ? (
            renderEmptyState ? (
              renderEmptyState()
            ) : (
              <ChatEmptyStateGuide />
            )
          ) : (
            messages.map((message, index) => {
              const compactionHere = index === noticeIndex ? compactionRow : null;

              if (message.role === "user" && choiceReceiptMessageIds.has(message.id)) {
                return compactionHere ? (
                  <Fragment key={message.id}>{compactionHere}</Fragment>
                ) : null;
              }

              const isLatestArcadiaHelp =
                !ARCADIA_HELP_LATEST_ONLY ||
                (lastArcadiaHelpMessageId != null && message.id === lastArcadiaHelpMessageId);

              const heard = heardMarks?.[message.id];
              const messageDispatches = dispatchesByMessage.get(message.id) ?? [];
              const hideInlineDispatches = messageDispatches.length > 0;

              return (
                <Fragment key={message.id}>
                  {hasRowContent(message, hideInlineDispatches) && (
                    <ChatMessage
                      aiActionPayload={
                        index === lastMessageIndex && liveAiAction.placement === "last-message"
                          ? liveAiAction.payload
                          : undefined
                      }
                      canRecover={
                        index === lastAssistantIndex && (status === "ready" || status === "error")
                      }
                      chatId={chatId}
                      canCapture={canCapture}
                      hideInlineDispatches={hideInlineDispatches}
                      isLatestArcadiaHelp={
                        isArcadiaHelpMessage(message) ? isLatestArcadiaHelp : undefined
                      }
                      isStreaming={
                        status == null
                          ? undefined
                          : status === "streaming" && index === lastMessageIndex
                      }
                      message={message}
                      showActions={showActions}
                      showModelBadge={!modelSummary.shouldUseThreadBadge}
                    />
                  )}
                  {heard ? (
                    <PersonaHeardMark label={heard.label} pulseKey={heard.pulseKey} />
                  ) : null}
                  {messageDispatches.length > 0 && (
                    <div className="space-y-stack-xs px-4" aria-label="Delegated work">
                      {messageDispatches.map((dispatch) => (
                        <InlineSubagentActivity
                          key={dispatch.toolCallId}
                          id={rowId(dispatch.goalId)}
                          dispatch={dispatch}
                          agent={liveAgentForDispatch(dispatch, agents ?? [])}
                          stopControls={stopControls}
                          threadId={
                            dispatch.threadId ??
                            agents?.find((agent) => agent.id === dispatch.agentId)?.threadId
                          }
                        />
                      ))}
                    </div>
                  )}
                  {compactionHere}
                </Fragment>
              );
            })
          )}
          {unplacedAgents.length > 0 && (
            <div className="space-y-stack-xs px-4" aria-label="Subagent activity">
              {unplacedAgents.map((agent) => (
                <InlineSubagentActivity
                  key={agent.id}
                  id={rowId(`current-${agent.id}`)}
                  agent={agent}
                  stopControls={stopControls}
                />
              ))}
            </div>
          )}
          {liveAiAction.placement === "after-user" && liveAiAction.payload ? (
            <div className="group/ai-message flex flex-col gap-2 rounded-lg p-4">
              <div className="ai-message max-w-full space-y-2 text-foreground">
                <ChatAIAction aiActionPayload={liveAiAction.payload} />
              </div>
            </div>
          ) : null}
          {turnNotice ? <ChatTurnNotice notice={turnNotice} /> : null}
        </div>
      </ConversationContent>
    </>
  );
};
