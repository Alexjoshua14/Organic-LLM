import type { KanbanChannelCommand } from "@/lib/schemas/kanban";
import type { IntrospectionGuidedState } from "@/lib/schemas/introspection";
import type { ContextBudgetEstimate } from "@/lib/chat/context-budget";
import type { JevTurnData } from "@/lib/arcadia/jev/types";
import type { ChatTurnStopReason } from "@/lib/chat/chat-turn-stop";
import type { ActivityTrailMetadata } from "@/lib/chat/activity-trail";
import type { PersonaReceipt } from "@/lib/personas/unified/session";

import { UIMessage } from "ai";

import { ExaSearchResultSource } from "@/lib/exa/types";

// Define your custom message type with data part schemas
export type MyUIMessage = UIMessage<
  never, // metadata type
  {
    notification: {
      message: string;
      level: "info" | "warning" | "error";
    };
  } // data parts type
>;

export type ChatUIMessage = UIMessage<
  ActivityTrailMetadata,
  {
    notification?: {
      message: string;
      level: "info" | "warning" | "error";
    };
    aiAction?: {
      action: ChatAIActionEnum;
      message?: string;
      sources?: ExaSearchResultSource[];
    };
    /** Ergon puppet channel: schema-validated kanban command streamed to the client store. */
    kanban?: KanbanChannelCommand;
    /** Introspection guided shell: stable overview + navigation state. */
    "introspection-view"?: IntrospectionGuidedState;
    /** Why a reply ended early, retained for recovery in the same thread. */
    "turn-stop"?: ChatTurnStopReason;
    /** Server-measured context budget for the assembled turn. */
    "context-budget"?: ContextBudgetEstimate;
    /** Arcadia Jev mode: what Jev decided for this turn. Persisted with the assistant message. */
    jev?: JevTurnData;
    /** Message dissection: the reply's one-line title, written when the reply finishes. */
    dissection?: { title: string; source: "verbatim" | "model" };
    /** Unified persona: the respond-or-hold receipt for the user's message. */
    "persona-receipt"?: PersonaReceipt;
    /**
     * Memories retrieved for this user message. Hidden in the transcript.
     * Expanded into model text while the message stays in the thread window.
     */
    "activated-memories"?: {
      memories: Array<{ id: string; text: string }>;
    };
    /**
     * Arcadia multitask: orchestrator thought-routing / direct-to-subagent dispatch.
     * Dashboard shell can render which thought went where.
     */
    "multitask-routing"?: import("@/lib/schemas/thought-routing").MultitaskInboundDispatch;
    /**
     * Arcadia multitask: live worker awareness (progress / milestone / completion / failure).
     */
    "multitask-worker"?: import("@/lib/schemas/subagent-runtime").WorkerAwarenessEvent;
  }
>;

export enum ChatAIActionEnum {
  Processing = "processing",
  Search = "search",
  Memory = "memory",
  Tool = "tool",
  Reasoning = "reasoning",
  Typing = "typing",
  Errored = "errored",
}
