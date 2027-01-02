import type { LanguageModelUsage, UIMessage, UIMessageStreamWriter } from "ai";
import type { ChatUIMessage } from "@/types/ai";
import type { ArcadiaMultitaskSendTargetParsed } from "@/lib/schemas/arcadia-multitask-send-target";
import type { WorkerGoal } from "@/lib/schemas/subagent-runtime";
import type { UserConnectorsProfile } from "@/lib/schemas/user-connectors";
import type {
  SubagentThreadRow,
  SubagentThreadSnapshot,
} from "@/lib/llm/subagents/threads/snapshot";
import type { SubagentThreadStatus } from "@/lib/llm/subagents/threads/status";
import type { WorktableSession, WorktableStore } from "@/lib/llm/subagents/worktable/session";
import type { UsageCostSum } from "@/data/supabase/llm-usage";
import type { SubagentRunSettings } from "@/lib/schemas/message-send-queue";
import type { SubagentMemoryAccess } from "../threads/memory-context";
import type { ContextSources } from "@/lib/llm/subagents/orchestrator/context-sources";
import type { SubagentSpendReservationPort } from "@/lib/llm/subagents/orchestrator/spend-reservation";
import type {
  WorkerInputRequest,
  WorkerInputInspection,
} from "@/lib/llm/subagents/worker/prepare-input";

import { resolveMultitaskSendTarget } from "@/lib/schemas/arcadia-multitask-send-target";
import { createDemoSubagents } from "@/lib/arcadia/multitask/demo-roster";
import {
  pickRosterSlotForRole,
  resolveSubagentIdentity,
} from "@/lib/arcadia/multitask/subagent-identity";
import {
  isOrchestratorDispatchEnabled,
  ORCHESTRATOR_MAX_AUTONOMOUS_DISPATCHES,
  getAutonomousSpendLimitUsd,
  RABBIT_HOLE_MAX_DISPATCHES_PER_TURN,
} from "@/lib/llm/subagents/orchestrator/constants";
import { dispatchMultitaskInbound } from "@/lib/llm/subagents/orchestrator/dispatch-inbound";
import { formatOrchestratorFragment } from "@/lib/llm/subagents/orchestrator/format-orchestrator-fragment";
import {
  createSubagentBudgetPolicy,
  selectSubagentModel,
  type SubagentPlanBudgetInput,
} from "@/lib/llm/subagents/orchestrator/cost-policy";
import { countAutonomousDispatchesSinceUser } from "@/lib/llm/subagents/orchestrator/orchestrator-tools";
import { formatMultitaskRoutingSystemFragment } from "@/lib/llm/subagents/orchestrator/format-routing-fragment";
import {
  createJevThoughtRouter,
  type ThoughtRouter,
  type ThoughtRouterWorker,
} from "@/lib/llm/subagents/orchestrator/thought-router";
import { buildSubagentGoalMessage } from "@/lib/llm/subagents/threads/messages";
import {
  buildSubagentThreadSnapshot,
  clampExcerpt,
  formatSubagentStatusFragment,
  SUBAGENT_SNAPSHOT_MESSAGE_WINDOW,
} from "@/lib/llm/subagents/threads/snapshot";
import {
  getHardSetSubagent,
  listRosterHardSetSubagents,
} from "@/lib/llm/subagents/hard-set/registry";
import {
  formatHardSetShellFragment,
  formatLockedSubagentThreadFragment,
} from "@/lib/llm/subagents/hard-set/shell";
import { formatWorktableFragment } from "@/lib/llm/subagents/worktable/render";
import { createWorktableSession } from "@/lib/llm/subagents/worktable/session";
import { createLogger } from "@/lib/logger";

const logger = createLogger("lib/llm/subagents/orchestrator/prepare-multitask-turn.ts");

/** Orchestrator-thread messages read to count automatic dispatches when there is no worktable. */
const AUTONOMOUS_DISPATCH_LOOKBACK_MESSAGES = 40;

export type SubagentThreadLinkLite = {
  threadId: string;
  parentThreadId: string;
  agentId: string;
};

/** Persistence + scheduling seams. {@link createMultitaskTurnDeps} wires the real ones. */
export type MultitaskTurnDeps = {
  getLink(threadId: string): Promise<SubagentThreadLinkLite | null>;
  /** The hard-set subagent a parentless thread is a shell for (Subagent lab), if any. */
  getHardSetShellAgentId?(threadId: string): Promise<string | null>;
  isMultitaskEnabled(threadId: string): Promise<boolean>;
  listChildren(parentThreadId: string): Promise<SubagentThreadRow[]>;
  ensureChild(args: {
    parentThreadId: string;
    agentId: string;
    title: string;
  }): Promise<string | null>;
  loadMessages(threadId: string, limit: number): Promise<UIMessage[]>;
  inspectWorkerInput?(input: WorkerInputRequest): Promise<WorkerInputInspection>;
  appendMessages(threadId: string, messages: UIMessage[]): Promise<boolean>;
  setStatus(threadId: string, status: SubagentThreadStatus): Promise<void>;
  recordUsage(args: {
    modelId: string;
    usage?: LanguageModelUsage;
    providerMetadata?: unknown;
    operation: "multitask_router" | "subagent_worker";
  }): void | Promise<void>;
  /** Persist an assignment for background dispatch, without awaiting the worker. */
  enqueueWorker(
    args: {
      goal: WorkerGoal;
      threadId: string;
      zeroDataRetention: boolean;
      memoryGeneration?: number;
    } & SubagentRunSettings
  ): Promise<void>;
  /** The owner's memories, rabbit holes and Strata pages. Absent: they can't be attached. */
  contextSources?: ContextSources;
  memoryAccess?: SubagentMemoryAccess;
  /** Spend limiter (COA-902). Absent: dispatch reports the reservation as unavailable. */
  spendReservation?: SubagentSpendReservationPort;
  /** The orchestrator thread's worktable store. Absent means the worktable is unavailable. */
  openWorktable?(threadId: string): WorktableStore;
  /** Owner's billed spend since `since`. Absent: automatic turns are bounded by count alone. */
  sumSpendSince?(since: Date): Promise<UsageCostSum>;
  router?: ThoughtRouter;
};

export type MultitaskStreamWriter = Pick<UIMessageStreamWriter<ChatUIMessage>, "write">;

export type PrepareMultitaskTurnInput = {
  chatId: string;
  ownerId: string;
  userText: string;
  sendTarget?: ArcadiaMultitaskSendTargetParsed | null;
  modelId: string;
  zeroDataRetention: boolean;
  writer?: MultitaskStreamWriter;
  deps: MultitaskTurnDeps;
  /** Heartbeat-triggered turn: no user spoke, so dispatches count against the automatic cap. */
  autonomous?: boolean;
  /** Orchestrator-authored dispatch (COA-258). Defaults to the env kill switch. */
  orchestratorDispatch?: boolean;
  /** When true (e.g. Rabbit Hole sessions), enable orchestration without checking threads.arcadia_multitask_enabled. */
  forceOrchestrator?: boolean;
  /** Optional user plan budget snapshot for self-managed budget prompt & gating. */
  planBudget?: SubagentPlanBudgetInput | null;
  /** Optional turn hard limit USD override. */
  hardLimitUsd?: number;
  /** Optional max parallel dispatches per turn override (e.g. 4 in Rabbit Hole). */
  maxDispatchesPerTurn?: number;
  /** Private connectors profile, so the orchestrator can route grounding to Reed, Lyra, and Archer. */
  userConnectors?: UserConnectorsProfile | null;
  now?: () => number;
};

export type PrepareMultitaskTurnResult = {
  role: "orchestrator" | "subagent";
  /** Set only for an owned child, not a standalone persona shell. */
  parentThreadId?: string;
  /**
   * In order. An orchestrator's are sent after the conversation as turn context; a subagent's
   * are appended to its system prompt.
   */
  systemFragments: string[];
  /** True when this orchestrator has at least one subagent thread (gates the reader tool). */
  hasSubagentThreads: boolean;
  /** The orchestrator writes its own dispatches: gates the worktable and dispatch tools. */
  orchestratorDispatch: boolean;
  /** This turn's worktable, shared with the tools. Null when unavailable or not orchestrating. */
  worktable: WorktableSession | null;
  /** Automatic dispatches left before the user speaks again; null on user turns. */
  autonomousRemaining: number | null;
  /** Set on a hard-set subagent's shell thread: the turn runs as that subagent. */
  hardSetAgentId?: string;
};

export function formatSubagentDirectChatFragment(agentId: string): string {
  const identity = resolveSubagentIdentity(agentId);

  return [
    "[Subagent thread]",
    `You are ${identity.name}, the ${identity.role} subagent in Organic LLM's Arcadia multitask shell.`,
    "The user is talking to you directly in your own thread. You can see only this thread — not",
    "the orchestrator's thread and not other subagents' threads. Messages marked “From the",
    "orchestrator” are your assignments. Stay in your role and keep replies focused on your work.",
  ].join("\n");
}

function rosterForRouter(snapshots: ReadonlyArray<SubagentThreadSnapshot>): ThoughtRouterWorker[] {
  const byAgent = new Map(snapshots.map((s) => [s.agentId, s]));
  const slots = createDemoSubagents().map((a) => ({
    id: a.id,
    name: a.name,
    role: a.role,
    goal: byAgent.get(a.id)?.lastGoal ?? a.goal,
  }));
  const locked = listRosterHardSetSubagents()
    .filter((a) => !a.rosterSlotId)
    .map((a) => ({
      id: a.id,
      name: a.name,
      role: a.role,
      goal: byAgent.get(a.id)?.lastGoal ?? a.blurb,
    }));
  const slotIds = new Set([...slots, ...locked].map((s) => s.id));
  const extras = snapshots
    .filter((s) => !slotIds.has(s.agentId))
    .map((s) => ({ id: s.agentId, name: s.name, role: s.role, goal: s.lastGoal ?? "" }));

  return [...slots, ...locked, ...extras];
}

function groupGoalsByAgent(goals: ReadonlyArray<WorkerGoal>): Map<string, WorkerGoal[]> {
  const byAgent = new Map<string, WorkerGoal[]>();

  for (const goal of goals) {
    byAgent.set(goal.agentId, [...(byAgent.get(goal.agentId) ?? []), goal]);
  }

  return byAgent;
}

/**
 * Arcadia multitask turn preparation, shared by `/api/chat` and the send queue.
 *
 * - On a subagent thread: no dispatch; the turn runs as that subagent over its own thread.
 * - On a hard-set subagent's shell thread: the same, with that subagent's own instructions —
 *   checked before the Multiagent flag, so a shell never orchestrates.
 * - With Multiagent off: no routing, assignments, or subagent context; answer in this thread.
 * - On an orchestrator thread with orchestrator-authored dispatch (default): no router. The
 *   orchestrator gets its role, roster and worktable, and delegates with its own tools.
 * - On an orchestrator thread with the kill switch off: route the message, write each assignment
 *   into the subagent's own thread, and schedule the run after the response.
 * - A message sent straight to one subagent is delivered verbatim either way.
 * Every orchestrator turn gets a status summary of every subagent thread. Never throws —
 * multitask trouble must not fail the orchestrator reply.
 */
export async function prepareArcadiaMultitaskTurn(
  input: PrepareMultitaskTurnInput
): Promise<PrepareMultitaskTurnResult | null> {
  const { chatId, ownerId, deps } = input;
  const now = input.now ?? Date.now;

  try {
    const link = await deps.getLink(chatId);

    if (link) {
      const locked = getHardSetSubagent(link.agentId);

      return {
        role: "subagent",
        parentThreadId: link.parentThreadId,
        systemFragments: [
          locked
            ? formatLockedSubagentThreadFragment(locked)
            : formatSubagentDirectChatFragment(link.agentId),
        ],
        ...(locked ? { hardSetAgentId: locked.id } : {}),
        hasSubagentThreads: false,
        orchestratorDispatch: false,
        worktable: null,
        autonomousRemaining: null,
      };
    }

    const shellAgent = getHardSetSubagent(await deps.getHardSetShellAgentId?.(chatId));

    if (shellAgent) {
      return {
        role: "subagent",
        systemFragments: [formatHardSetShellFragment(shellAgent)],
        hasSubagentThreads: false,
        orchestratorDispatch: false,
        worktable: null,
        autonomousRemaining: null,
        hardSetAgentId: shellAgent.id,
      };
    }

    if (!input.forceOrchestrator && !(await deps.isMultitaskEnabled(chatId))) return null;

    const children = await deps.listChildren(chatId);
    const snapshots = await Promise.all(
      children.map(async (row) =>
        buildSubagentThreadSnapshot(
          row,
          await deps.loadMessages(row.threadId, SUBAGENT_SNAPSHOT_MESSAGE_WINDOW),
          now()
        )
      )
    );
    const childByAgent = new Map(children.map((row) => [row.agentId, row]));
    const systemFragments: string[] = [];
    const orchestratorDispatch = input.orchestratorDispatch ?? isOrchestratorDispatchEnabled();
    const autonomous = input.autonomous === true;
    const routeInbound =
      input.userText.trim().length > 0 &&
      (!orchestratorDispatch || resolveMultitaskSendTarget(input.sendTarget).kind === "subagent");
    let worktable: WorktableSession | null = null;
    let autonomousRemaining: number | null = null;
    let autonomousStop: "spend" | undefined;

    if (orchestratorDispatch) {
      worktable = deps.openWorktable ? createWorktableSession(deps.openWorktable(chatId)) : null;
      let table = worktable ? await worktable.read() : null;

      // The user spoke: automatic turns get their full allowance back.
      if (
        worktable &&
        table &&
        !autonomous &&
        (table.autonomousDispatches > 0 || table.autonomousSince)
      ) {
        const reset = await worktable.mutate((t) => ({
          ok: true as const,
          worktable: { ...t, autonomousDispatches: 0, autonomousSince: null },
          value: null,
        }));

        if (reset.ok) table = reset.worktable;
      }
      // First automatic turn since the user spoke: start the spend window here.
      if (worktable && table && autonomous && !table.autonomousSince) {
        const at = new Date(now()).toISOString();
        const started = await worktable.mutate((t) => ({
          ok: true as const,
          worktable: { ...t, autonomousSince: t.autonomousSince ?? at },
          value: null,
        }));

        if (started.ok) table = started.worktable;
      }
      if (!table) worktable = null;

      if (autonomous) {
        // The worktable holds the counter; without it, count from this thread's own history.
        const used = table
          ? table.autonomousDispatches
          : countAutonomousDispatchesSinceUser(
              await deps.loadMessages(chatId, AUTONOMOUS_DISPATCH_LOOKBACK_MESSAGES)
            );

        autonomousRemaining = Math.max(0, ORCHESTRATOR_MAX_AUTONOMOUS_DISPATCHES - used);

        if (autonomousRemaining > 0 && table?.autonomousSince && deps.sumSpendSince) {
          const spend = await deps.sumSpendSince(new Date(table.autonomousSince));

          // Fail closed on a read error; a missing ledger (unmigrated) leaves the count cap.
          if (
            spend.status === "error" ||
            (spend.status === "ok" && spend.usd >= getAutonomousSpendLimitUsd())
          ) {
            autonomousRemaining = 0;
            autonomousStop = "spend";
          }
        }
      }

      const budgetSnapshot =
        input.planBudget !== undefined || input.hardLimitUsd !== undefined
          ? createSubagentBudgetPolicy({
              planBudget: input.planBudget,
              hardLimitUsd: input.hardLimitUsd,
              maxParallelDispatches: input.maxDispatchesPerTurn,
              zeroDataRetention: input.zeroDataRetention,
            }).snapshot()
          : undefined;

      systemFragments.push(
        formatOrchestratorFragment({
          snapshots,
          autonomous,
          autonomousRemaining,
          autonomousStop,
          budget: budgetSnapshot,
          maxDispatchesPerTurn: input.maxDispatchesPerTurn,
          connectors: input.userConnectors,
        }),
        formatWorktableFragment(table)
      );
    }

    if (routeInbound) {
      const roster = rosterForRouter(snapshots);
      const busy = new Set(snapshots.filter((s) => s.status === "working").map((s) => s.agentId));
      const router =
        deps.router ??
        createJevThoughtRouter({
          ownerId,
          onUsage: (usage) => deps.recordUsage({ ...usage, operation: "multitask_router" }),
        });

      const inbound = await dispatchMultitaskInbound({
        text: input.userText,
        sendTarget: input.sendTarget,
        workers: roster,
        orchestratorId: chatId,
        router,
        now,
        resolveNewSubagentId: (role) => {
          const slot = pickRosterSlotForRole(role, { busyAgentIds: busy });

          if (slot) busy.add(slot);

          return slot;
        },
      });

      // The fallback router cannot justify a second specialist. Consolidate its thoughts into
      // one run for one idle worker; keep all remaining work visible to the orchestrator.
      if (inbound.mode === "routed") {
        const selected: WorkerGoal[] = [];

        for (const [agentId, goals] of groupGoalsByAgent(inbound.assignedGoals)) {
          if (
            selected.length > 0 ||
            snapshots.some((s) => s.agentId === agentId && s.status === "working")
          ) {
            inbound.directThoughts.push(...goals.map((g) => g.goal));
            for (const thought of inbound.routing?.thoughts ?? []) {
              if (goals.some((g) => g.goal === thought.text)) {
                thought.disposition = {
                  kind: "direct",
                  reason:
                    "Budget-first policy: no additional worker was started; handle here or await existing work.",
                };
              }
            }
            continue;
          }
          selected.push({
            ...goals[0]!,
            goal: [...new Set(goals.map((g) => g.goal))].join("\n\n"),
          });
        }
        inbound.assignedGoals = selected;
      }
      const workerSelection = selectSubagentModel({ zeroDataRetention: input.zeroDataRetention });

      if (!workerSelection.ok) throw new Error(workerSelection.error);
      // An explicit send to a subagent honors the user's selected chat model.
      const workerModelId =
        inbound.mode === "direct_to_subagent" ? input.modelId : workerSelection.modelId;

      const threadIdByAgent = new Map<string, string>();
      const fallbackGoals: WorkerGoal[] = [];

      for (const [agentId, goals] of groupGoalsByAgent(inbound.assignedGoals)) {
        const identity = resolveSubagentIdentity(agentId);
        const threadId =
          childByAgent.get(agentId)?.threadId ??
          (await deps.ensureChild({
            parentThreadId: chatId,
            agentId,
            title: `${identity.name} · ${identity.role}`,
          }));

        if (!threadId) {
          fallbackGoals.push(...goals);
          continue;
        }

        // Write the assignment before scheduling: the thread is never empty (blank-chat
        // auto-delete) and the board shows `working` the moment the stream ends.
        const saved = await deps.appendMessages(
          threadId,
          goals.map((g) =>
            buildSubagentGoalMessage({
              goal: g.goal,
              goalId: g.goalId,
              id: g.goalId,
              modelId: workerModelId,
              ...(inbound.mode === "routed" ? { modelTier: workerSelection.tier } : {}),
              // Only the user's own words sent straight to this subagent can ask for a change.
              access: inbound.mode === "direct_to_subagent" ? "write" : "read",
            })
          )
        );

        if (!saved) throw new Error("Could not persist subagent assignment");
        await deps.setStatus(threadId, "working");
        threadIdByAgent.set(agentId, threadId);

        upsertWorkingSnapshot(snapshots, { agentId, threadId, goal: goals.at(-1)!.goal, now });

        for (const goal of goals) {
          await deps.enqueueWorker({
            goal,
            threadId,
            modelId: workerModelId,
            zeroDataRetention: input.zeroDataRetention,
            ...(deps.memoryAccess ? { memoryGeneration: deps.memoryAccess.generation } : {}),
          });
        }
      }

      if (fallbackGoals.length > 0) {
        // Missing schema must never restore the old blocking behavior or invent a delegation.
        const unavailable = new Set(fallbackGoals.map((goal) => goal.goalId));

        inbound.assignedGoals = inbound.assignedGoals.filter(
          (goal) => !unavailable.has(goal.goalId)
        );
        inbound.directThoughts.push(...fallbackGoals.map((goal) => goal.goal));
        systemFragments.push(
          "Subagent storage is unavailable. No background worker was started for the unassigned work; answer it here and explain that delegation is unavailable."
        );
      }

      input.writer?.write({
        type: "data-multitask-routing",
        data: {
          sendTarget: inbound.sendTarget,
          mode: inbound.mode,
          routing: inbound.routing,
          deliveredAgentId: inbound.deliveredAgentId,
          deliveredText: inbound.deliveredText,
          assignedGoals: inbound.assignedGoals.map((g) => ({
            goalId: g.goalId,
            agentId: g.agentId,
            goal: g.goal,
            ...(threadIdByAgent.has(g.agentId) ? { threadId: threadIdByAgent.get(g.agentId) } : {}),
          })),
          directThoughts: inbound.directThoughts,
        },
        transient: true,
      });
      systemFragments.push(formatMultitaskRoutingSystemFragment(inbound));
      if (orchestratorDispatch && inbound.mode === "direct_to_subagent") {
        systemFragments.push(
          "This message was already delivered verbatim to that subagent. Do not dispatch it again; dispatch only genuinely new work."
        );
      }
    }

    const statusFragment = formatSubagentStatusFragment(snapshots);

    if (statusFragment) systemFragments.push(statusFragment);

    return {
      role: "orchestrator",
      systemFragments,
      hasSubagentThreads: snapshots.length > 0,
      orchestratorDispatch,
      worktable,
      autonomousRemaining,
    };
  } catch (err) {
    logger.error(
      "prepareArcadiaMultitaskTurn",
      `multitask preparation failed: ${err instanceof Error ? err.message : String(err)}`
    );

    return null;
  }
}

/**
 * Prepare a Rabbit Hole chat turn as a subagent mesh orchestrator with parallel delegation
 * (`maxDispatchesPerTurn = 4`) and live plan budget awareness.
 */
export async function prepareRabbitHoleMultitaskTurn(
  input: Omit<PrepareMultitaskTurnInput, "forceOrchestrator">
): Promise<PrepareMultitaskTurnResult | null> {
  return prepareArcadiaMultitaskTurn({
    ...input,
    forceOrchestrator: true,
    orchestratorDispatch: input.orchestratorDispatch ?? true,
    maxDispatchesPerTurn: input.maxDispatchesPerTurn ?? RABBIT_HOLE_MAX_DISPATCHES_PER_TURN,
  });
}

function upsertWorkingSnapshot(
  snapshots: SubagentThreadSnapshot[],
  args: { agentId: string; threadId: string; goal: string; now: () => number }
): void {
  const at = new Date(args.now()).toISOString();
  const existing = snapshots.find((s) => s.agentId === args.agentId);

  if (existing) {
    existing.status = "working";
    existing.statusAt = at;
    existing.lastGoal = clampExcerpt(args.goal);

    return;
  }

  const identity = resolveSubagentIdentity(args.agentId);

  snapshots.push({
    agentId: args.agentId,
    threadId: args.threadId,
    name: identity.name,
    role: identity.role,
    status: "working",
    statusAt: at,
    lastMessageId: null,
    lastGoal: clampExcerpt(args.goal),
    lastOutcome: null,
  });
}
