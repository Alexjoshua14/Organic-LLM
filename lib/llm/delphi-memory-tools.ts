import type { Message } from "mem0ai/oss";

import { type ToolSet, tool } from "ai";

import {
  commitMemoryInputSchema,
  flagPayloadSchema,
  linkMemoriesInputSchema,
  proposeMemoryInputSchema,
  emptyOptionalText,
  requireDelphiToolText,
} from "@/lib/llm/delphi-memory-tool-schemas";
import {
  PENDING_WRITE_GUIDANCE,
  pendingReceipt,
  placeholderError,
  placeholderField,
  writeReceiptsEnabled,
} from "@/lib/llm/write-receipts";
import { createLogger } from "@/lib/logger";
import { addMemoryForUser } from "@/lib/memory/operations";

const logger = createLogger("lib/llm/delphi-memory-tools.ts");

export {
  DELPHI_MEMORY_TEXT_MAX,
  commitMemoryInputSchema,
  proposeMemoryInputSchema,
} from "@/lib/llm/delphi-memory-tool-schemas";

/** Narrowed UI stream writer for Delphi's commit receipt (cast from the shared chat writer). */
export type DelphiMemoryStreamWriter = {
  write: (
    part:
      | {
          type: "data-memoryCommitted";
          data: { id: string; text: string; topic?: string; revision: number };
          transient?: boolean;
        }
      | {
          type: "data-memoryCommitFailed";
          data: { text: string; topic?: string; error: string };
          transient?: boolean;
        }
  ) => void;
};

export type DelphiMemoryToolsParams = {
  sbUserId: string;
  chatId: string;
  writer?: DelphiMemoryStreamWriter;
  memoryGeneration?: number;
  sourceMessageId?: string;
};

export type DelphiMemoryToolsOptions = {
  /** Wire deferred stubs (`link_memories`, `flag_*`) into the toolset. Off by default until persistence ships. */
  includeDeferredTools?: boolean;
  memory?: {
    add: typeof addMemoryForUser;
  };
};

/**
 * Deferred Delphi tools (`link_memories`, `flag_for_followup`, `flag_for_review`) are
 * defined inline in `createDelphiMemoryTools` (they need request context: `sbUserId` /
 * `chatId`) and registered when `includeDeferredTools` is set.
 */

/**
 * Delphi-only tools (plus `search_memories` registered separately in compileChatTools).
 */
export function createDelphiMemoryTools(
  params: DelphiMemoryToolsParams,
  options?: DelphiMemoryToolsOptions
): {
  tools: ToolSet;
  toolInstructions: string;
} {
  const { sbUserId, chatId, writer } = params;

  const propose_memory = tool({
    description:
      "Validate and echo a candidate memory for hard-commit confirmation. Does not write to Mem0.",
    inputSchema: proposeMemoryInputSchema,
    execute: async ({ text, rationale }) => {
      const normalized = requireDelphiToolText(text, "text");
      const rationaleTrimmed = emptyOptionalText(rationale);

      logger.log("propose_memory", "draft", {
        charCount: normalized.length,
        hasRationale: Boolean(rationaleTrimmed),
      });

      return {
        status: "draft" as const,
        text: normalized,
        charCount: normalized.length,
      };
    },
  });

  const commit_memory = tool({
    description:
      "Store one intentional memory in the user's Mem0 corpus. Use after soft commit or after the user confirms a proposal. Does not replace search_memories. On failure (success: false) the save could not be confirmed — there is no session queue or automatic retry; tell the user honestly and offer a single manual retry. A receipt with status pending means the write is not confirmed: say it is pending and do not retry.",
    inputSchema: commitMemoryInputSchema,
    execute: async ({ text, topic }, { toolCallId }) => {
      const body = requireDelphiToolText(text, "text");
      const topicTrimmed = emptyOptionalText(topic);
      const empty = placeholderField({ text: body });

      if (empty) {
        return {
          success: false as const,
          error: placeholderError(empty),
          memories: [],
          persisted: false as const,
        };
      }

      const metadata: Record<string, unknown> = {
        source: "delphi",
        chat_id: chatId,
      };

      if (topicTrimmed) {
        metadata.topic = topicTrimmed;
      }

      // A Delphi draft is assistant-authored. Keep the turn and call identities with the save.
      const messages: Message[] = [{ role: "user", content: body }];

      const verify = writeReceiptsEnabled();
      // The write reads back only the id it produced, owner-checked, inside the same operation.
      const result = await (options?.memory?.add ?? addMemoryForUser)(sbUserId, {
        messages,
        metadata,
        infer: false,
        generation: params.memoryGeneration,
        sourceMessageId: params.sourceMessageId,
        sourceCallId: toolCallId,
        ...(verify ? { verifyVerbatim: true } : {}),
      });

      if (result.error != null) {
        logger.error("commit_memory", result.error);

        writer?.write({
          type: "data-memoryCommitFailed",
          data: {
            text: body,
            error: result.error,
            ...(topicTrimmed ? { topic: topicTrimmed } : {}),
          },
          transient: true,
        });

        return {
          success: false as const,
          error: result.error,
          memories: [],
          persisted: false as const,
          guidance:
            "The save could not be confirmed. Ask the user to check Memory before retrying. Do not promise to file later or hold this for the session.",
        };
      }

      const stored = result.data?.results ?? [];
      const receipt = verify ? (result.receipt ?? pendingReceipt("memory", null)) : null;

      // No `success` flag and no "Filed" chip: neither a save nor a failure was established.
      if (receipt?.status === "pending") {
        return { status: "pending" as const, receipt, guidance: PENDING_WRITE_GUIDANCE };
      }

      // Surface what was actually filed so the chamber can show a "Filed … / Undo" receipt.
      const first = stored[0];
      const revision: unknown = first?.metadata?.revision;

      if (
        !first?.id ||
        typeof revision !== "number" ||
        !Number.isSafeInteger(revision) ||
        revision < 1
      ) {
        return {
          status: "pending" as const,
          receipt: pendingReceipt("memory", null),
          guidance: PENDING_WRITE_GUIDANCE,
        };
      }
      writer?.write({
        type: "data-memoryCommitted",
        data: {
          id: first.id,
          revision,
          text: first.memory,
          ...(topicTrimmed ? { topic: topicTrimmed } : {}),
        },
        transient: true,
      });

      return {
        success: true as const,
        memories: stored,
        count: stored.length,
        ...(receipt ? { receipt } : {}),
      };
    },
  });

  const link_memories = tool({
    description:
      "Connect two existing memories after the user agrees. v1 is Mem0-local only (not the future product knowledge graph). Persistence deferred: Mem0 OSS update() is text-only; Phase 2 adds Supabase or metadata linking.",
    inputSchema: linkMemoriesInputSchema,
    execute: async () => ({
      ok: false as const,
      deferred: true as const,
      message:
        "link_memories persistence is not available yet. Capture the relationship in commit_memory text, or retry after linking is implemented.",
    }),
  });

  // Automatic flags cannot create user-approved feedback.
  const flag_for_followup = tool({
    description: "Follow-up flag persistence is unavailable; feedback requires user approval.",
    inputSchema: flagPayloadSchema,
    execute: async () => ({
      ok: false as const,
      stored: false as const,
      message: "Nothing was saved. The user can submit feedback from the memory's thumbs controls.",
    }),
  });

  const flag_for_review = tool({
    description: "Review flag persistence is unavailable; feedback requires user approval.",
    inputSchema: flagPayloadSchema,
    execute: async () => ({
      ok: false as const,
      stored: false as const,
      message: "Nothing was saved. The user can submit feedback from the memory's thumbs controls.",
    }),
  });

  const toolInstructions = [
    "Delphi tools:",
    "- propose_memory: echo a draft only; no Mem0 write.",
    "- commit_memory: store one distilled memory (metadata includes source=delphi and this chat id). Prefer infer-off verbatim text. If success is false, the save could not be confirmed — no queue exists; say so plainly and offer at most one retry.",
    "- link_memories: currently returns deferred=true until persistence lands.",
    "- flag_for_followup / flag_for_review: do not persist anything. Only the user can submit feedback from the memory controls.",
  ].join("\n");

  const tools: ToolSet = {
    propose_memory,
    commit_memory,
  };

  if (options?.includeDeferredTools) {
    Object.assign(tools, { link_memories, flag_for_followup, flag_for_review });
  }

  return { tools, toolInstructions };
}

/** Tool description for search_memories when the Delphi experience is active. */
export const DELPHI_SEARCH_MEMORIES_DESCRIPTION =
  "Search the user's memory corpus at session start and when cross-referencing. Use a focused query; results are ranked for recall.";
