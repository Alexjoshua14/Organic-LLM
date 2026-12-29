import type { UIMessage } from "ai";
import type { MessageSendQueueRow } from "@/lib/schemas/message-send-queue";
import type { SubagentThreadRow } from "./snapshot";

import { SUBAGENT_GOAL_MESSAGE_SOURCE } from "./messages";
import { buildSubagentResumeMessage, readSubagentStop } from "./resume";
import { resolveEffectiveSubagentStatus, type SubagentThreadStatus } from "./status";

import { SUBAGENT_THREAD_CONTEXT_MESSAGES } from "@/lib/llm/subagents/worker/cost-limits";

type SubagentRun = NonNullable<MessageSendQueueRow["payload"]["subagentRun"]>;

/** Everything here is already scoped to one owner, one orchestrator and one subagent thread. */
export type StoppedRunDeps = {
  /** Timestamp the user saw on the board, before the request reached the server. */
  observedStatusAt: number | null;
  loadRow(): Promise<SubagentThreadRow | null>;
  loadMessages(limit: number): Promise<UIMessage[]>;
  loadMessage(id: string): Promise<UIMessage | null>;
  /** Applies only while the row still reads `from`. Returns its new timestamp, else null. */
  moveStatus(
    from: Pick<SubagentThreadRow, "status" | "statusAt">,
    to: SubagentThreadStatus
  ): Promise<string | null>;
  appendMessage(message: UIMessage): Promise<boolean>;
  listOpenItems(): Promise<MessageSendQueueRow[]>;
  loadItem(id: string): Promise<MessageSendQueueRow | null>;
  enqueue(args: {
    id: string;
    zeroDataRetention: boolean | undefined;
    subagentRun: SubagentRun;
  }): Promise<boolean>;
  /** Frees what a killed run could not: its queue item, stream marker and lease. */
  clearDeadRun(items: readonly MessageSendQueueRow[]): Promise<void>;
};

export type StoppedRunResult = { ok: true } | { ok: false; status: 404 | 409 | 503; error: string };

const NOT_FOUND = { ok: false, status: 404, error: "Subagent not found" } as const;
const CHANGED = {
  ok: false,
  status: 409,
  error: "This subagent just changed. Check its latest status, then try again.",
} as const;
const WORKING = { ok: false, status: 409, error: "This subagent is already working." } as const;

/** Clears "Needs attention". The thread, its messages and the option to resume all stay. */
export async function dismissStoppedSubagent(
  deps: Pick<StoppedRunDeps, "loadRow" | "moveStatus" | "observedStatusAt">,
  now: number = Date.now()
): Promise<StoppedRunResult> {
  const row = await deps.loadRow();

  if (!row) return NOT_FOUND;
  if (row.statusAt && Date.parse(row.statusAt) !== deps.observedStatusAt) return CHANGED;
  const status = resolveEffectiveSubagentStatus(row.status, row.statusAt, now);

  if (status === "working") return WORKING;
  // Dismissed already, perhaps in another tab, or finished since.
  if (status !== "blocked") return { ok: true };

  return (await deps.moveStatus(row, "idle")) ? { ok: true } : CHANGED;
}

/**
 * Queues another run of the assignment a subagent stopped in. The run keeps the assignment's goal
 * id, model, tools, access and privacy setting; its limits start again. The status change comes
 * first and applies once, so two clicks queue one run.
 */
export async function resumeStoppedSubagent(
  deps: StoppedRunDeps,
  options: { newId: () => string; now?: number }
): Promise<StoppedRunResult> {
  const now = options.now ?? Date.now();
  const row = await deps.loadRow();

  if (!row) return NOT_FOUND;
  if (row.statusAt && Date.parse(row.statusAt) !== deps.observedStatusAt) return CHANGED;
  const status = resolveEffectiveSubagentStatus(row.status, row.statusAt, now);

  if (status === "working") return WORKING;
  const runs = (await deps.listOpenItems()).filter((item) => item.payload.subagentRun);
  const dispatching = runs.filter((item) => item.status === "dispatching");

  // A queued assignment can start long after the row was marked working.
  if (
    dispatching.some(
      (item) =>
        resolveEffectiveSubagentStatus("working", item.dispatched_at ?? item.updated_at, now) ===
        "working"
    )
  )
    return WORKING;

  // Work held for a free slot only needs dispatching again. Clear any dead predecessor first,
  // even if Dismiss has already moved the thread to idle.
  const waiting = runs.length > dispatching.length;
  const continuation = waiting ? null : await loadContinuation(deps, status);

  if (continuation && !continuation.ok) return continuation;
  const movedAt = await deps.moveStatus(row, "working");

  if (!movedAt) return CHANGED;
  let appended = false;

  try {
    if (dispatching.length) await deps.clearDeadRun(dispatching);
    if (!continuation) return { ok: true };
    const { original, recent, stop, item, settings } = continuation;
    const message = buildSubagentResumeMessage({
      id: options.newId(),
      original,
      recent,
      cause: stop.cause,
    });

    appended = await deps.appendMessage(message);
    if (!appended) throw new Error("Could not save the continuation");
    // The first run's spend hold is already settled, so it must not be settled again.
    const run = { ...settings };

    delete run.reservationId;
    const queued = await deps.enqueue({
      id: message.id,
      zeroDataRetention: item.payload.zeroDataRetention,
      subagentRun: { ...run, assignedAt: now, messageId: message.id },
    });

    if (!queued) throw new Error("Could not queue the continuation");

    return { ok: true };
  } catch {
    // Once the continuation is in the thread, "blocked" keeps the subagent resumable.
    await deps
      .moveStatus({ status: "working", statusAt: movedAt }, appended ? "blocked" : status)
      .catch(() => null);

    return {
      ok: false,
      status: 503,
      error: "The subagent couldn't be resumed. Nothing was lost; try again.",
    };
  }
}

async function loadContinuation(deps: StoppedRunDeps, status: SubagentThreadStatus) {
  const recent = await deps.loadMessages(SUBAGENT_THREAD_CONTEXT_MESSAGES);
  const stop = readSubagentStop(status, recent);

  if (!stop.goalId || !stop.resumable)
    return {
      ok: false,
      status: 409,
      error: "This subagent has no stopped work to resume.",
    } as const;
  const [original, item] = await Promise.all([
    deps.loadMessage(stop.goalId),
    deps.loadItem(stop.goalId),
  ]);
  const settings = item?.payload.subagentRun;

  if (
    (original?.metadata as { source?: string } | undefined)?.source !==
      SUBAGENT_GOAL_MESSAGE_SOURCE ||
    !original ||
    !item ||
    !settings
  )
    return {
      ok: false,
      status: 409,
      error: "The original assignment is no longer available. Ask Organic to send it again.",
    } as const;

  return { ok: true, original, recent, stop, item, settings } as const;
}
