import type { UIMessage } from "ai";
import type { SubagentContext } from "./context-items";
import type { SavedSubagentWork } from "./saved-work";
import type { SubagentModelTier } from "@/lib/llm/subagents/orchestrator/cost-policy";
import type { SubagentAccess } from "@/lib/llm/subagents/worker/tool-access";
import type { ContextBudgetUsage } from "@/lib/chat/context-budget";
import type { ChatEffortLevel } from "@/lib/schemas/chat-effort";

import { randomUUID } from "crypto";

import {
  describeSubagentFinish,
  isSubagentFinishReason,
  type SubagentFinishReason,
} from "./finish-reason";

/**
 * Message conventions inside a subagent's own thread. The orchestrator's assignment arrives as a
 * `user` turn tagged `source: "orchestrator"`, so the worker reads its thread like any chat.
 */
export const SUBAGENT_GOAL_MESSAGE_SOURCE = "orchestrator";
const SUBAGENT_GOAL_TEXT_PREFIX = "From the orchestrator:";

export const SUBAGENT_REPLY_MESSAGE_SOURCE = "subagent-worker";

export type SubagentGoalMessageMetadata = {
  source: typeof SUBAGENT_GOAL_MESSAGE_SOURCE;
  goalId: string;
  /** Server-imposed restriction carried with the encrypted assignment through the queue. */
  ergonReadOnly?: true;
  /** Server-selected model queued for this assignment. Older assignments may omit it. */
  modelId?: string;
  /** Budget policy for orchestrator-authored assignments. Direct sends may omit it. */
  modelTier?: SubagentModelTier;
  modelReason?: string;
  /**
   * The orchestrator's brief when context was sent with it (COA-258). The text holds brief plus
   * context; cards, snapshots and the worker's reminder use the brief alone.
   */
  brief?: string;
  /** Effort and tools chosen for this assignment (see `dispatch_subagent`). */
  dispatch?: { effort: ChatEffortLevel; tools: string[] | null };
  /** Worktable bundles sent with this assignment. */
  bundles?: Array<{ id: string; name: string }>;
  /** Whether the run gets tools that change things. Missing means read-only. */
  access?: SubagentAccess;
  /** Encrypted with the assignment; metadata is excluded from model conversion. */
  subagentContext?: SubagentContext;
  /** The user asked a stopped run to carry on. Same goal id, new message and new limits. */
  resumed?: true;
};

export type SubagentReplyMessageMetadata = {
  source: typeof SUBAGENT_REPLY_MESSAGE_SOURCE;
  goalId: string;
  modelId: string;
  failed?: true;
  /** Why the run ended. Older replies omit it. */
  finishReason?: SubagentFinishReason;
  /** What the run had gathered when it stopped short. Only a resumed run reads it. */
  work?: SavedSubagentWork;
  contextUsage?: ContextBudgetUsage;
};

/** How the run behind a reply ended, or null when it just finished or never said. */
export function subagentReplyFinish(message: UIMessage | undefined): string | null {
  const metadata = message?.metadata as Partial<SubagentReplyMessageMetadata> | undefined;

  return metadata?.source === SUBAGENT_REPLY_MESSAGE_SOURCE &&
    isSubagentFinishReason(metadata.finishReason)
    ? describeSubagentFinish(metadata.finishReason, metadata.failed !== true)
    : null;
}

/** Plain text of a UI message (text parts only). */
export function uiMessageText(message: UIMessage, trim = true): string {
  const text = message.parts
    .filter((part): part is { type: "text"; text: string } => part.type === "text")
    .map((part) => part.text)
    .join("");

  return trim ? text.trim() : text;
}

/** Assignment text without the “From the orchestrator:” label. */
export function stripSubagentGoalPrefix(text: string): string {
  const trimmed = text.trim();

  return trimmed.startsWith(SUBAGENT_GOAL_TEXT_PREFIX)
    ? trimmed.slice(SUBAGENT_GOAL_TEXT_PREFIX.length).trim()
    : trimmed;
}

/** The assignment itself: the stored brief, else the text without its label. */
export function subagentGoalBrief(message: UIMessage): string {
  const brief = (message.metadata as Partial<SubagentGoalMessageMetadata> | undefined)?.brief;

  return typeof brief === "string" && brief.trim()
    ? brief.trim()
    : stripSubagentGoalPrefix(uiMessageText(message));
}

export function buildSubagentGoalMessage(args: {
  goal: string;
  goalId: string;
  ergonReadOnly?: true;
  id?: string;
  modelId?: string;
  modelTier?: SubagentModelTier;
  modelReason?: string;
  /** Rendered context sent below the brief. */
  context?: string;
  bundles?: Array<{ id: string; name: string }>;
  access?: SubagentAccess;
  subagentContext?: SubagentContext;
}): UIMessage<SubagentGoalMessageMetadata> {
  const brief = args.goal.trim();
  const context = args.context?.trim();

  return {
    id: args.id ?? randomUUID(),
    role: "user",
    metadata: {
      source: SUBAGENT_GOAL_MESSAGE_SOURCE,
      goalId: args.goalId,
      ...(args.ergonReadOnly ? { ergonReadOnly: true } : {}),
      ...(args.modelId ? { modelId: args.modelId } : {}),
      ...(args.modelTier ? { modelTier: args.modelTier } : {}),
      ...(args.modelReason ? { modelReason: args.modelReason } : {}),
      ...(context ? { brief } : {}),
      ...(args.bundles?.length ? { bundles: args.bundles } : {}),
      ...(args.access ? { access: args.access } : {}),
      ...(args.subagentContext ? { subagentContext: args.subagentContext } : {}),
    },
    parts: [
      {
        type: "text",
        text: `${SUBAGENT_GOAL_TEXT_PREFIX}\n${brief}${context ? `\n\n${context}` : ""}`,
      },
    ],
  };
}

export function buildSubagentReplyMessage(args: {
  text: string;
  goalId: string;
  modelId: string;
  failed?: boolean;
  finishReason?: SubagentFinishReason;
  work?: SavedSubagentWork;
  id?: string;
  toolParts?: UIMessage["parts"];
  contextUsage?: ContextBudgetUsage;
}): UIMessage<SubagentReplyMessageMetadata> {
  return {
    id: args.id ?? randomUUID(),
    role: "assistant",
    metadata: {
      source: SUBAGENT_REPLY_MESSAGE_SOURCE,
      goalId: args.goalId,
      modelId: args.modelId,
      ...(args.failed ? { failed: true as const } : {}),
      ...(args.finishReason ? { finishReason: args.finishReason } : {}),
      ...(args.work ? { work: args.work } : {}),
      ...(args.contextUsage ? { contextUsage: args.contextUsage } : {}),
    },
    parts: [...(args.toolParts ?? []), { type: "text", text: args.text }],
  };
}
