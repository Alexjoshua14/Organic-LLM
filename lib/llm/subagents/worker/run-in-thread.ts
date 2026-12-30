import type { UsageSurface } from "@/lib/usage/surfaces";
import type { GatewayProviderOptions } from "@ai-sdk/gateway";
import type { LanguageModelUsage, ModelMessage, UIMessage } from "ai";
import type { WorkerAwarenessEvent, WorkerGoal } from "@/lib/schemas/subagent-runtime";
import type { SubagentThreadStatus } from "@/lib/llm/subagents/threads/status";
import type { RunWorkerGoalResult } from "@/lib/llm/subagents/worker/run";
import type { HardSetSubagent } from "@/lib/llm/subagents/hard-set/types";
import type { ContextBudgetUsage } from "@/lib/chat/context-budget";
import type { ChatEffortLevel, EffortProviderOptions } from "@/lib/schemas/chat-effort";
import type { SubagentRunProgress } from "./cost-limits";
import type {
  SaveSubagentActivity,
  SubagentActivityRecord,
  SubagentToolHooks,
} from "@/lib/llm/subagents/threads/activity-record";

import { randomUUID } from "crypto";

import { generateText, isStepCount } from "ai";

import { resolveAssignmentMemory } from "../threads/memory-resolution";
import {
  isMemoryItem,
  memoryIsCurrent,
  reusablePageIds,
  type SubagentMemoryAccess,
} from "../threads/memory-context";

import {
  compactSubagentStepMessages,
  SUBAGENT_RESUME_INPUT_TOKENS,
  subagentRunLimits,
  withSubagentCostLimits,
} from "./cost-limits";
import { hasReport, planOutOfTimeReport, planReportRecovery, requireReport } from "./deliverable";
import { replayableMessages } from "./replay";
import { researchToolParts } from "./research-tool-parts";
import {
  buildSubagentThreadSystem,
  prepareWorkerTools,
  SUBAGENT_THREAD_CONTEXT_MESSAGES,
  trimModelMessagesToPreflight,
  workerModelMessages,
} from "./prepare-input";

import {
  defaultOrchestratorAwarenessBus,
  type OrchestratorAwarenessBus,
} from "@/lib/llm/subagents/orchestrator/awareness";
import { createActivityRecorder } from "@/lib/llm/subagents/threads/activity-record";
import {
  SubagentStopError,
  type SubagentFinishReason,
} from "@/lib/llm/subagents/threads/finish-reason";
import { buildLockedWorkerSystem } from "@/lib/llm/subagents/hard-set/shell";
import { readSubagentContext } from "@/lib/llm/subagents/threads/context-items";
import { isResumedAssignment } from "@/lib/llm/subagents/threads/resume";
import { createWorkCollector, withSavedWork } from "@/lib/llm/subagents/threads/saved-work";
import { summarizeContextBudgetUsage } from "@/lib/chat/context-budget-usage";
import {
  buildSubagentGoalMessage,
  buildSubagentReplyMessage,
} from "@/lib/llm/subagents/threads/messages";
import {
  milestoneFromOutcome,
  shortError,
  summarizeOutcome,
} from "@/lib/llm/subagents/worker/run-with-model";
import { buildEffortProviderOptions } from "@/lib/schemas/chat-effort";
import { gatewayAttribution } from "@/lib/usage/gateway-attribution";
import { createLlmBudgetHooks, isPlanBudgetStopError } from "@/lib/plans/llm-budget-hooks";

/** Messages of the subagent's own thread handed to the model each run. */
export { SUBAGENT_THREAD_CONTEXT_MESSAGES, buildSubagentThreadSystem } from "./prepare-input";

/** Persistence for one subagent thread. Implementations must scope every call to the owner. */
export type SubagentThreadStore = {
  loadMessages(threadId: string, limit: number): Promise<UIMessage[]>;
  loadMessage?(threadId: string, messageId: string): Promise<UIMessage | null>;
  appendMessages(threadId: string, messages: UIMessage[]): Promise<boolean>;
  setStatus(threadId: string, status: SubagentThreadStatus): Promise<void>;
  /** Omit to run without recording tool activity for the board. */
  saveActivity?(
    threadId: string,
    ...args: Parameters<SaveSubagentActivity>
  ): ReturnType<SaveSubagentActivity>;
};

export type SubagentTurnGenerate = (args: {
  usageSurface?: UsageSurface;
  chatId: string;
  /** A locked subagent's tool policy; omitted flags use the worker defaults. */
  tools?: HardSetSubagent["tools"];
  initialMessageCount: number;
  sbUserId: string;
  model: string;
  system: string;
  messages: ModelMessage[];
  assignment?: UIMessage;
  memoryAccess?: SubagentMemoryAccess;
  toolAllowlist?: ReadonlyArray<string>;
  toolHooks?: SubagentToolHooks;
  providerOptions: EffortProviderOptions & {
    gateway: Pick<GatewayProviderOptions, "zeroDataRetention" | "user" | "tags">;
  };
}) => Promise<{
  text: string;
  finishReason?: SubagentFinishReason;
  toolParts?: UIMessage["parts"];
  usage?: LanguageModelUsage;
  providerMetadata?: unknown;
  contextUsage?: ContextBudgetUsage;
}>;

export type SubagentUsageRecorder = (args: {
  modelId: string;
  usage?: LanguageModelUsage;
  providerMetadata?: unknown;
}) => void | Promise<void>;

export type RunSubagentThreadTurnInput = {
  usageSurface?: UsageSurface;
  goal: WorkerGoal;
  threadId: string;
  modelId: string;
  ownerId: string;
  /** The user's ZDR setting for this turn — worker calls honour it like the orchestrator's. */
  zeroDataRetention: boolean;
  /** The dispatch's reasoning effort; `auto` or omitted keeps the provider default. */
  effort?: ChatEffortLevel;
  /** The dispatch's narrowing of the subagent's tools. */
  toolAllowlist?: ReadonlyArray<string>;
  workerName?: string;
  workerRole?: string;
  /** A hard-set subagent locked into the roster: runs on its own instructions and tool policy. */
  lockedPersona?: HardSetSubagent;
  store: SubagentThreadStore;
  /** Exact owned assignment loaded by the queue, independent of the history window. */
  assignment?: UIMessage;
  memoryAccess?: SubagentMemoryAccess;
  /** For a resumed run: the tool activity already on the board for this assignment. */
  previousActivity?: SubagentActivityRecord | null;
  generate?: SubagentTurnGenerate;
  recordUsage?: SubagentUsageRecorder;
  bus?: OrchestratorAwarenessBus;
  now?: () => number;
};

/**
 * A run shares its route's 300 seconds with the orchestrator's own reply, so work and report
 * together aim for under four minutes. Past the first mark a run stops calling tools; past the
 * second it is stopped, and reports from what it had. The SDK waits for a tool that is still
 * running, so one started late can push past that; the report then gets the shorter time.
 */
const WRAP_UP_AFTER_MS = 120_000;
const WORK_TIMEOUT_MS = 180_000;
const REPORT_TIMEOUT_MS = 40_000;
const LATE_REPORT_TIMEOUT_MS = 20_000;

const MEMORY_CHANGED =
  "Saved memory changed during this assignment. Dispatch it again for current context.";

async function requireWorkerMemory(memory?: SubagentMemoryAccess) {
  if (memory && !(await memoryIsCurrent(memory))) throw new Error(MEMORY_CHANGED);
}

const defaultGenerate: SubagentTurnGenerate = async (args) => {
  const {
    system,
    chatId,
    initialMessageCount,
    sbUserId,
    assignment,
    memoryAccess,
    tools: toolPolicy,
    toolAllowlist,
    toolHooks,
    ...options
  } = args;
  const research = toolPolicy?.research === true;
  const limits = subagentRunLimits(research, options.model);

  let messages = options.messages;
  const prepare = (messageCount: number) =>
    prepareWorkerTools({
      chatId,
      initialMessageCount: messageCount,
      sbUserId,
      assignment,
      memoryAccess,
      system,
      toolPolicy,
      toolAllowlist,
      model: options.model,
      messages,
    });
  let prepared = await prepare(initialMessageCount);

  if (assignment && isResumedAssignment(assignment)) {
    const compacted = compactSubagentStepMessages({
      messages,
      instructions: prepared.instructions,
      toolSchemaText: prepared.toolSchemaText,
      maxInputTokens: SUBAGENT_RESUME_INPUT_TOKENS,
    });

    if (compacted.compacted) {
      messages = compacted.messages;
      prepared = await prepare(messages.length);
    }
  }
  const historyMode = assignment ? readSubagentContext(assignment)?.history.mode : undefined;

  if (
    (!historyMode || historyMode === "continue") &&
    prepared.budget.estimatedInputTokens + prepared.budget.reservedToolTokens >
      prepared.budget.inputLimitTokens &&
    messages.length > 1
  ) {
    const trimmed = trimModelMessagesToPreflight({
      messages,
      instructions: prepared.instructions,
      toolSchemaText: prepared.toolSchemaText,
      modelId: options.model,
    });

    if (trimmed.messages.length < messages.length) {
      messages = trimmed.messages;
      prepared = trimmed.inspection.fits
        ? await prepare(messages.length)
        : { ...prepared, budget: trimmed.inspection.budget };
    }
  }

  const { tools, instructions, toolSchemaText, budget } = prepared;

  if (
    assignment &&
    readSubagentContext(assignment) &&
    budget.estimatedInputTokens + budget.reservedToolTokens > budget.inputLimitTokens
  )
    throw new SubagentStopError(
      `Subagent input needs ${budget.estimatedInputTokens} estimated tokens plus ${budget.reservedToolTokens} for tool results. Select less history/context or start a fresh assignment.`,
      "input_limit"
    );

  const hasTools = Object.keys(tools).length > 0;
  const hooks = createLlmBudgetHooks({
    ownerId: sbUserId,
    modelId: options.model,
    surface: args.usageSurface,
    operation: "subagent_worker",
    route: "/api/chat/queue",
  });

  const budgetHooks = {
    ...hooks,
    async prepareStep() {
      const step = await hooks.prepareStep();

      await requireWorkerMemory(memoryAccess);

      return step;
    },
  };

  const startedAt = Date.now();
  const abortSignal = AbortSignal.timeout(WORK_TIMEOUT_MS);
  const run: { progress?: SubagentRunProgress } = {};
  const limitHooks = withSubagentCostLimits(budgetHooks, {
    instructions,
    toolSchemaText,
    research,
    modelId: options.model,
    wrapUpAt: startedAt + WRAP_UP_AFTER_MS,
    onStepReady: (progress) => {
      run.progress = progress;
    },
  });
  // Null when time ran out: what the run had gathered can still become a report.
  const result = await generateText({
    ...options,
    onToolExecutionStart: toolHooks?.onToolExecutionStart,
    onToolExecutionEnd: toolHooks?.onToolExecutionEnd,
    messages,
    ...limitHooks,
    onStepFinish: async (step) => {
      // The SDK stops between steps, so time can run out right after a tool returned.
      if (run.progress) {
        run.progress = {
          ...run.progress,
          steps: [...run.progress.steps, step],
          messages: [...run.progress.messages, ...step.response.messages],
        };
      }
      await limitHooks.onStepFinish(step);
    },
    instructions,
    maxOutputTokens: limits.maxOutputTokens,
    tools,
    toolChoice: hasTools ? "auto" : "none",
    stopWhen: isStepCount(limits.maxSteps),
    // A provider retry inside one SDK step cannot revalidate its context.
    maxRetries: memoryAccess ? 0 : 1,
    abortSignal,
  }).catch((error: unknown) => {
    if (abortSignal.aborted) return null;
    throw error;
  });

  const runInput = {
    modelId: options.model,
    research,
    instructions,
    messages,
    toolSchemaText,
  };
  const recovery = result
    ? planReportRecovery(result, runInput)
    : planOutOfTimeReport(run.progress, runInput);
  const finishReason: SubagentFinishReason = !result
    ? "time_limit"
    : result.finishReason === "length"
      ? "output_limit"
      : (run.progress?.wrapUp ?? "completed");
  const draft =
    result?.finishReason === "length" && hasReport(result.text) ? result.text.trim() : undefined;
  // Tools are declared because the evidence holds their calls, but none can run. The call shares
  // the ledger, and always has some time left to it.
  const report = recovery
    ? await generateText({
        model: options.model,
        providerOptions: options.providerOptions,
        instructions,
        tools,
        toolChoice: "none",
        ...recovery,
        ...budgetHooks,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(
          Math.max(
            LATE_REPORT_TIMEOUT_MS,
            startedAt + WORK_TIMEOUT_MS + REPORT_TIMEOUT_MS - Date.now()
          )
        ),
      }).catch((error: unknown) => {
        const what = !result
          ? "The worker ran out of time, and the report request failed"
          : result.finishReason === "length"
            ? "The report was cut off, and the request for a shorter one failed"
            : "The tools finished, but the report request failed";
        const stop = stopReason(error);

        throw new SubagentStopError(
          `${what}: ${shortError(error)}`,
          stop === "error" && finishReason !== "completed" ? finishReason : stop,
          { draft, cause: error }
        );
      })
    : null;

  if (report && report.finishReason !== "stop") {
    throw new SubagentStopError(
      "The final report was interrupted. The assignment is incomplete.",
      report.finishReason === "length" ? "output_limit" : "provider_stopped",
      { draft: hasReport(report.text) ? report.text.trim() : draft }
    );
  }
  const workSteps = result?.steps ?? run.progress?.steps ?? [];

  return {
    text: report ? requireReport(report.text, draft) : (result?.text ?? ""),
    finishReason,
    ...(research ? { toolParts: researchToolParts(workSteps) } : {}),
    usage: result?.totalUsage,
    providerMetadata: result?.providerMetadata,
    contextUsage: summarizeContextBudgetUsage(
      options.model,
      [...workSteps, ...(report?.steps ?? [])],
      true
    ),
  };
};

function stopReason(error: unknown): SubagentStopError["finishReason"] {
  if (error instanceof SubagentStopError) return error.finishReason;

  return isPlanBudgetStopError(error) ? "plan_limit" : "error";
}

/**
 * One async worker run inside the subagent's own thread: read only that thread, reply into it,
 * and keep `subagent_status` honest. Never throws — failures land as `blocked` plus a short note.
 */
export async function runSubagentThreadTurn(
  input: RunSubagentThreadTurnInput
): Promise<RunWorkerGoalResult> {
  const bus = input.bus ?? defaultOrchestratorAwarenessBus;
  const now = input.now ?? Date.now;
  const generate = input.generate ?? defaultGenerate;
  const { goal, threadId, store } = input;
  const events: WorkerAwarenessEvent[] = [];

  const publish = (event: WorkerAwarenessEvent) => {
    events.push(event);
    bus.publish(goal.orchestratorId, event);
  };

  await store.setStatus(threadId, "working").catch(() => undefined);
  const activity = store.saveActivity
    ? createActivityRecorder({
        goalId: goal.goalId,
        previous: input.previousActivity,
        save: (record, claim) => store.saveActivity!(threadId, record, claim),
      })
    : null;
  let memoryAccess: SubagentMemoryAccess | undefined;
  const reusablePages = new Set<string>();
  const work = createWorkCollector(reusablePages);
  const toolHooks: SubagentToolHooks = {
    onToolExecutionStart: (event) => {
      work.onToolExecutionStart(event);
      activity?.onToolExecutionStart(event);
    },
    onToolExecutionEnd: (event) => {
      work.onToolExecutionEnd(event);
      activity?.onToolExecutionEnd(event);
    },
  };

  publish({
    kind: "progress",
    goalId: goal.goalId,
    agentId: goal.agentId,
    narrative: "Accepted goal — calling model.",
    progressPct: 0,
    at: now(),
    assignedGoal: goal.goal,
  });

  try {
    const recent = await store.loadMessages(threadId, SUBAGENT_THREAD_CONTEXT_MESSAGES);
    const original =
      input.assignment ??
      recent.find((message) => message.id === goal.goalId) ??
      buildSubagentGoalMessage({ goal: goal.goal, goalId: goal.goalId, id: goal.goalId });
    const needsMemory =
      input.lockedPersona?.tools.memory || readSubagentContext(original)?.items.some(isMemoryItem);

    memoryAccess =
      needsMemory && (await memoryIsCurrent(input.memoryAccess)) ? input.memoryAccess : undefined;
    const assignment = await resolveAssignmentMemory(original, memoryAccess);
    const context = readSubagentContext(assignment);
    let history = recent.filter((message) => message.id !== assignment.id);

    if (context) {
      const frozen = await Promise.all(
        context.history.messageIds.map(async (id) => {
          const message =
            history.find((candidate) => candidate.id === id) ??
            (await store.loadMessage?.(threadId, id));

          if (!message)
            throw new Error(
              "Selected assignment history is no longer available. Dispatch again with current history or fresh mode."
            );

          return message;
        })
      );

      history = frozen;
    }
    for (const id of reusablePageIds(assignment)) reusablePages.add(id);
    if (isResumedAssignment(assignment))
      history = withSavedWork(history, goal.goalId, reusablePages);

    // A reply saved from a direct chat can hold thinking from that chat's own prompt and tools.
    const messages = replayableMessages(
      await workerModelMessages(history, assignment),
      input.modelId
    );

    await requireWorkerMemory(memoryAccess);
    const result = await generate({
      usageSurface: input.usageSurface,
      memoryAccess,
      chatId: threadId,
      initialMessageCount: history.length + 1,
      assignment,
      sbUserId: input.ownerId,
      model: input.modelId,
      system: input.lockedPersona
        ? buildLockedWorkerSystem(input.lockedPersona)
        : buildSubagentThreadSystem(input.workerName, input.workerRole),
      ...(input.lockedPersona
        ? {
            tools: {
              ...input.lockedPersona.tools,
              memory: !!memoryAccess && input.lockedPersona.tools.memory === true,
            },
          }
        : {}),
      messages,
      ...(input.toolAllowlist ? { toolAllowlist: input.toolAllowlist } : {}),
      toolHooks,
      providerOptions: {
        ...buildEffortProviderOptions(input.modelId, input.effort),
        gateway: {
          zeroDataRetention: input.zeroDataRetention,
          ...gatewayAttribution({ userId: input.ownerId, operation: "subagent_worker" }),
        },
      },
    });

    // The production generator meters each step. Injected generators retain their recorder.
    if (input.generate)
      await input.recordUsage?.({
        modelId: input.modelId,
        usage: result.usage,
        providerMetadata: result.providerMetadata,
      });

    await requireWorkerMemory(memoryAccess);
    const text = requireReport(result.text);
    const cutShort = result.finishReason !== undefined && result.finishReason !== "completed";

    const saved = await store.appendMessages(threadId, [
      buildSubagentReplyMessage({
        text,
        toolParts: result.toolParts,
        goalId: goal.goalId,
        modelId: input.modelId,
        finishReason: result.finishReason,
        work: cutShort ? work.saved() : undefined,
        contextUsage:
          result.contextUsage ??
          (result.usage
            ? summarizeContextBudgetUsage(
                input.modelId,
                [{ usage: result.usage, providerMetadata: result.providerMetadata }],
                true
              )
            : undefined),
      }),
    ]);

    if (!saved) throw new Error("Could not save subagent result");
    await activity?.flush();
    await store.setStatus(threadId, "done");

    const summary = summarizeOutcome(text);

    publish({
      kind: "milestone",
      goalId: goal.goalId,
      agentId: goal.agentId,
      milestone: { id: randomUUID(), label: milestoneFromOutcome(summary), at: now() },
      at: now(),
    });
    publish({ kind: "completion", goalId: goal.goalId, agentId: goal.agentId, summary, at: now() });

    return { runtimeRole: "worker", goalId: goal.goalId, events, completed: true };
  } catch (err) {
    const revoked = memoryAccess && !(await memoryIsCurrent(memoryAccess));
    const error = revoked ? MEMORY_CHANGED : shortError(err);
    const draft = !revoked && err instanceof SubagentStopError ? err.draft : undefined;

    await store
      .appendMessages(threadId, [
        buildSubagentReplyMessage({
          text: `I couldn't finish this: ${error}${draft ? `\n\nUnfinished draft:\n\n${draft}` : ""}`,
          goalId: goal.goalId,
          modelId: input.modelId,
          failed: true,
          finishReason: stopReason(err),
          work: revoked ? undefined : work.saved(),
        }),
      ])
      .catch(() => false);
    await activity?.flush();
    await store.setStatus(threadId, "blocked").catch(() => undefined);
    publish({ kind: "failure", goalId: goal.goalId, agentId: goal.agentId, error, at: now() });

    return { runtimeRole: "worker", goalId: goal.goalId, events, completed: false };
  }
}
