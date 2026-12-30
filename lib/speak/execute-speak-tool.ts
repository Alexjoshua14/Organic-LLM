import "server-only";

import type { SpeakModalities } from "@/lib/schemas/speak-modalities";
import type { SpeakToolClientEffect } from "@/lib/speak/types";

import { createHash } from "node:crypto";

import { after } from "next/server";
import { z } from "zod";

import { ensureChatHasTitle, updateChatSummary } from "@/lib/llm/chat-helpers";
import {
  isToolAllowedForSession,
  normalizeRenderGenUiArgs,
  StageVoiceTurnSchema,
  RefreshComponentSchema,
  RenderGenUiSchema,
  SearchMemoriesSchema,
  ShowCopyableTextSchema,
  ShowWebPreviewSchema,
  SpeakToolNameSchema,
  SummarizeThreadSchema,
  UpdateDisplayTextSchema,
  UpdateThreadTitleSchema,
  UpsertUiStateSchema,
  type SpeakToolName,
} from "@/lib/llm/compile-speak-tools";
import { createLogger } from "@/lib/logger";
import {
  buildSpeakToolTraceRecord,
  formatArgIssues,
  formatSpeakToolTraceLog,
  type SpeakToolSurface,
} from "@/lib/speak/tool-trace";
import {
  ARCADIA_MEMORY_MIN_SCORE,
  selectMemoriesForPrompt,
  formatMemoryEvidence,
} from "@/lib/memory/memory-relevance";
import { memoryStillCurrent } from "@/lib/memory/lifecycle/authority";
import { searchMemoriesWithL1Cache } from "@/lib/memory/memory-search-cache";
import { assertSpeakBudgetOrClose, getSpeakRealtimeSession } from "@/lib/rate-limit/speak-realtime";

const logger = createLogger("lib/speak/execute-speak-tool.ts");

/** Voice wants a few strong hits, not an inventory: fetch wide, keep the top three. */
const SPEAK_MEMORY_TOOL_LIMIT = 3;
const SPEAK_MEMORY_TOOL_OVERFETCH = 12;

export type { SpeakToolClientEffect } from "@/lib/speak/types";

export type SpeakToolExecuteResult = {
  ok: boolean;
  error?: string;
  /** Payload the Realtime model should receive as the tool result. */
  modelResult: Record<string, unknown>;
  /** Side effects for the Speak UI (returned to the client). */
  clientEffects: SpeakToolClientEffect[];
  /** Why the arguments were rejected, as `path: message` lines. Also sent to the model. */
  issues?: string[];
};

function randomInstanceId(): string {
  return crypto.randomUUID();
}

type SpeakToolCallArgs = {
  userId: string;
  sessionId: string;
  name: string;
  argumentsJson: string;
  clerkUserId?: string;
  callId?: string;
  utterance?: { id: string; text: string } | null;
};

/**
 * Runs one Realtime tool call and logs one structured record for it (`speak_tool_call`, or
 * `speak_tool_rejected` for every refusal): tool, surface, reason, rejected fields, a hashed
 * session id, a trace id, and the input's outline without its values, which can hold the user's
 * words. See `buildSpeakToolTraceRecord` in `lib/speak/tool-trace.ts`.
 */
export async function executeSpeakRealtimeTool(
  args: SpeakToolCallArgs
): Promise<SpeakToolExecuteResult> {
  const started = performance.now();
  const context: SpeakToolCallContext = { surface: "unknown" };
  const result = await executeSpeakRealtimeToolUnlogged(args, context);
  const record = buildSpeakToolTraceRecord({
    tool: args.name,
    surface: context.surface,
    traceId: args.callId ?? crypto.randomUUID(),
    sessionHash: createHash("sha256").update(args.sessionId).digest("hex").slice(0, 12),
    argumentsJson: args.argumentsJson,
    ok: result.ok,
    ms: performance.now() - started,
    error: result.error,
    issues: result.issues,
    effects: result.clientEffects.map((effect) => effect.type),
  });

  // One JSON line: an object argument is printed only to depth 2, which cuts the input outline
  // off exactly where a rejection is explained, and wraps across lines that grep cannot follow.
  const line = formatSpeakToolTraceLog(record);

  if (result.ok) logger.log("tool", line);
  else logger.warn("tool", line);

  return result;
}

/** Filled while the call runs, for the log record. */
type SpeakToolCallContext = { surface: SpeakToolSurface };

async function executeSpeakRealtimeToolUnlogged(
  args: SpeakToolCallArgs,
  context: SpeakToolCallContext
): Promise<SpeakToolExecuteResult> {
  const session = await getSpeakRealtimeSession(args.sessionId);

  if (session) context.surface = session.stage ? "stage" : "speak";

  if (!session || session.userId !== args.userId || session.status !== "active") {
    return {
      ok: false,
      error: "Session not found or closed",
      modelResult: { error: "Session not found or closed" },
      clientEffects: [],
    };
  }

  const budget = await assertSpeakBudgetOrClose({
    sessionId: args.sessionId,
    userId: args.userId,
  });

  if (!budget.ok || budget.shouldClose) {
    return {
      ok: false,
      error: budget.error ?? "Budget exhausted",
      modelResult: { error: budget.error ?? "Budget exhausted" },
      clientEffects: [],
    };
  }

  const nameParsed = SpeakToolNameSchema.safeParse(args.name);

  if (!nameParsed.success) {
    return {
      ok: false,
      error: "Unknown tool",
      modelResult: { error: "Unknown tool" },
      clientEffects: [],
    };
  }

  const toolName = nameParsed.data;

  const memoryEnabled =
    session.memoryEnabled === true &&
    session.memoryGeneration !== undefined &&
    (await memoryStillCurrent(args.userId, { generation: session.memoryGeneration }));
  const allowed = isToolAllowedForSession(toolName, {
    modalities: session.modalities,
    memoryEnabled,
    stage: session.stage,
  });

  if (!allowed || (toolName === "summarize_thread" && !memoryEnabled)) {
    return {
      ok: false,
      error: "Tool not enabled for this session",
      modelResult: { error: "Tool not enabled for this session" },
      clientEffects: [],
    };
  }

  let rawArgs: unknown = {};

  try {
    rawArgs = args.argumentsJson ? JSON.parse(args.argumentsJson) : {};
  } catch {
    return {
      ok: false,
      error: "Invalid tool arguments JSON",
      modelResult: { error: "Invalid tool arguments JSON" },
      clientEffects: [],
    };
  }

  if (toolName === "read_stage") {
    const { StageReadArgsSchema, buildStageRead } = await import("@/lib/stage/voice-read");
    const parsed = StageReadArgsSchema.safeParse(rawArgs);

    if (!parsed.success) return invalidArgs(parsed.error);

    try {
      const [{ readStage }, { getThreadScreen }] = await Promise.all([
        import("@/lib/stage/store"),
        import("@/data/supabase/chat"),
      ]);
      const state = session.stageSettings?.jevStage
        ? (await (await import("@/lib/jev-stage/store")).readJevStage(args.userId)).stage
        : (await readStage(args.userId)).state;
      const result = await buildStageRead(
        { ownerId: args.userId, state, read: parsed.data },
        { getThreadScreen }
      );

      return { ok: true, modelResult: { ok: true, ...result }, clientEffects: [] };
    } catch {
      return {
        ok: false,
        error: "Stage could not be read.",
        modelResult: { ok: false, error: "The Stage could not be read right now." },
        clientEffects: [],
      };
    }
  }

  if (toolName === "stage_turn") {
    const parsed = StageVoiceTurnSchema.safeParse(rawArgs);

    if (!parsed.success || !args.clerkUserId || !args.callId)
      return invalidArgs(parsed.success ? undefined : parsed.error);
    if (session.stageSettings?.jevStage) {
      const { runJevSpeakTurn } = await import("@/lib/jev-stage/speak");

      return runJevSpeakTurn({
        ownerId: args.userId,
        clerkUserId: args.clerkUserId,
        sessionId: args.sessionId,
        callId: args.callId,
        message: parsed.data.message,
        utterance: args.utterance,
        settings: session.stageSettings,
      });
    }
    const { checkStageLimit } = await import("@/lib/stage/limit");

    if (!(await checkStageLimit(args.userId, true)))
      return {
        ok: false,
        error: "Too many requests",
        modelResult: { error: "Too many requests" },
        clientEffects: [],
      };
    const { runStageTurn } = await import("@/lib/stage/turn");
    // Stable UUID per server tool call: a redelivery must not schedule the design twice.
    const hash = createHash("sha256").update(`${args.sessionId}:${args.callId}`).digest("hex");
    const requestId = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;

    try {
      const state = await runStageTurn(
        { ownerId: args.userId, clerkUserId: args.clerkUserId },
        parsed.data.message,
        requestId,
        session.stageSettings
      );
      const navigated = state.viewCommand?.id === requestId;
      const { stageViews } = await import("@/lib/stage/views");
      const selected = navigated
        ? stageViews(state).find(
            (entry) =>
              entry.view.kind === state.viewCommand!.target.kind &&
              entry.view.id === state.viewCommand!.target.id
          )
        : null;
      const newReply = state.messages.find(
        (message) => message.id === requestId && message.role === "user"
      )
        ? state.messages.findLast((message) => message.role === "assistant" && !message.author)
            ?.text
        : null;
      const reply = newReply ?? (selected ? `Showing ${selected.name}.` : undefined);

      return {
        ok: true,
        modelResult: {
          ok: true,
          reply,
          view: state.viewCommand?.target ?? null,
          revision: state.revision,
          designStatus: state.design?.status ?? null,
        },
        clientEffects: navigated ? [{ type: "stage_view", command: state.viewCommand! }] : [],
      };
    } catch {
      return {
        ok: false,
        error: "Stage could not finish this request. Please try again.",
        modelResult: {
          ok: false,
          error: "Stage could not finish this request. It may be busy; please try again.",
        },
        clientEffects: [],
      };
    }
  }

  return runSpeakTool({
    name: toolName,
    memoryGeneration: memoryEnabled ? session.memoryGeneration : undefined,
    rawArgs,
    modalities: session.modalities,
    threadId: session.threadId,
    userId: args.userId,
  });
}

async function runSpeakTool(args: {
  name: Exclude<SpeakToolName, "stage_turn" | "read_stage">;
  rawArgs: unknown;
  memoryGeneration?: number;
  modalities: SpeakModalities;
  threadId: string | null;
  userId: string;
}): Promise<SpeakToolExecuteResult> {
  switch (args.name) {
    case "read_ergon": {
      const { readSpeakErgon } = await import("@/lib/speak/ergon-read");
      const result = await readSpeakErgon(args.userId, args.rawArgs);

      return {
        ok: !result.error,
        ...(result.error ? { error: String(result.error) } : {}),
        modelResult: result,
        clientEffects: [],
      };
    }
    case "update_display_text": {
      const parsed = UpdateDisplayTextSchema.safeParse(args.rawArgs);

      if (!parsed.success) {
        return invalidArgs(parsed.error);
      }

      return {
        ok: true,
        modelResult: { ok: true },
        clientEffects: [{ type: "display_text", text: parsed.data.text }],
      };
    }
    case "show_copyable_text": {
      const parsed = ShowCopyableTextSchema.safeParse(args.rawArgs);

      if (!parsed.success) {
        return invalidArgs(parsed.error);
      }

      const instanceId = randomInstanceId();

      return {
        ok: true,
        modelResult: { ok: true, shown: true },
        clientEffects: [{ type: "copyable_text", instanceId, ...parsed.data }],
      };
    }
    case "render_gen_ui": {
      const parsed = RenderGenUiSchema.safeParse(normalizeRenderGenUiArgs(args.rawArgs));

      if (!parsed.success) {
        return invalidArgs(parsed.error);
      }

      const instanceId = parsed.data.instanceId ?? randomInstanceId();

      return {
        ok: true,
        modelResult: { ok: true, instanceId },
        clientEffects: [{ type: "gen_ui", block: parsed.data.block, instanceId }],
      };
    }
    case "refresh_component": {
      const parsed = RefreshComponentSchema.safeParse(args.rawArgs);

      if (!parsed.success) {
        return invalidArgs(parsed.error);
      }

      return {
        ok: true,
        modelResult: { ok: true },
        clientEffects: [{ type: "refresh_component", instanceId: parsed.data.instanceId }],
      };
    }
    case "upsert_ui_state": {
      const parsed = UpsertUiStateSchema.safeParse(args.rawArgs);

      if (!parsed.success) {
        return invalidArgs(parsed.error);
      }

      return {
        ok: true,
        modelResult: { ok: true, count: parsed.data.items.length },
        clientEffects: [
          {
            type: "upsert_ui_state",
            surfaceId: parsed.data.surfaceId,
            items: parsed.data.items,
          },
        ],
      };
    }
    case "show_web_preview": {
      const parsed = ShowWebPreviewSchema.safeParse(args.rawArgs);

      if (!parsed.success) {
        return invalidArgs(parsed.error);
      }

      return {
        ok: true,
        modelResult: { ok: true },
        clientEffects: [
          {
            type: "web_preview",
            url: parsed.data.url,
            title: parsed.data.title,
          },
        ],
      };
    }
    case "search_memories": {
      const parsed = SearchMemoriesSchema.safeParse(args.rawArgs);

      if (!parsed.success) {
        return invalidArgs(parsed.error);
      }

      const query = parsed.data.query.trim();
      const run = await searchMemoriesWithL1Cache(args.userId, query, SPEAK_MEMORY_TOOL_OVERFETCH);

      if (
        run.result.error ||
        args.memoryGeneration === undefined ||
        !(await memoryStillCurrent(args.userId, { generation: args.memoryGeneration }))
      ) {
        logger.warn("search_memories", "Memory search unavailable");

        return {
          ok: false,
          error: run.result.error ?? "Memory unavailable",
          modelResult: {
            ok: false,
            memories: [],
            count: 0,
            error: "Memory is unavailable right now",
          },
          clientEffects: [],
        };
      }

      const memories = selectMemoriesForPrompt(run.result.data?.results ?? [], {
        maxIncluded: SPEAK_MEMORY_TOOL_LIMIT,
        minScore: ARCADIA_MEMORY_MIN_SCORE,
      }).map(formatMemoryEvidence);

      logger.log("search_memories", "memory_search_ok", {
        queryLength: query.length,
        cacheHit: run.metrics.cacheHit,
        searchMs: Math.round(run.metrics.memorySearchMs),
        count: memories.length,
      });

      return {
        ok: true,
        modelResult: { ok: true, memories, count: memories.length },
        clientEffects: [],
      };
    }
    case "update_thread_title": {
      const parsed = UpdateThreadTitleSchema.safeParse(args.rawArgs);

      if (!parsed.success) {
        return invalidArgs(parsed.error);
      }

      scheduleNanobot(args.threadId, "update_thread_title", async (threadId) => {
        await ensureChatHasTitle(threadId);
        if (parsed.data.hint) {
          logger.log("nanobot", `title hint: ${parsed.data.hint}`);
        }
      });

      return {
        ok: true,
        modelResult: { ok: true, scheduled: Boolean(args.threadId) },
        clientEffects: [],
      };
    }
    case "summarize_thread": {
      const parsed = SummarizeThreadSchema.safeParse(args.rawArgs);

      if (!parsed.success) {
        return invalidArgs(parsed.error);
      }

      scheduleNanobot(args.threadId, "summarize_thread", async (threadId) => {
        await updateChatSummary(threadId, args.memoryGeneration);
      });

      return {
        ok: true,
        modelResult: { ok: true, scheduled: Boolean(args.threadId) },
        clientEffects: [],
      };
    }
    default: {
      const _exhaustive: never = args.name;

      return {
        ok: false,
        error: `Unhandled tool ${_exhaustive}`,
        modelResult: { error: "Unhandled tool" },
        clientEffects: [],
      };
    }
  }
}

function invalidArgs(error?: z.ZodError): SpeakToolExecuteResult {
  const issues = error ? formatArgIssues(error) : undefined;

  return {
    ok: false,
    error: "Invalid tool arguments",
    modelResult: {
      error: "Invalid tool arguments",
      ...(issues?.length
        ? { issues, fix: "Correct these fields and call the tool again once." }
        : {}),
    },
    clientEffects: [],
    ...(issues?.length ? { issues } : {}),
  };
}

function scheduleNanobot(
  threadId: string | null,
  label: string,
  fn: (threadId: string) => Promise<unknown>
): void {
  if (!threadId) {
    logger.log("nanobot", `Skipped ${label}: no threadId`);

    return;
  }

  after(() => {
    void fn(threadId).catch((err) => {
      logger.warn(
        "nanobot",
        `${label} failed: ${err instanceof Error ? err.message : String(err)}`
      );
    });
  });
}

/** Re-export for tests. */
export const SpeakToolArgsProbe = z.object({}).passthrough();
