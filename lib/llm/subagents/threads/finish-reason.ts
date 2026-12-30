/**
 * Why a subagent's run ended. Saved on its reply, so the orchestrator (and the heartbeat) can tell
 * a limit from a failure and knows what to do next.
 */
export const SUBAGENT_FINISH_REASONS = [
  "completed",
  "cost_limit",
  "output_limit",
  "step_limit",
  "time_limit",
  "input_limit",
  "plan_limit",
  "needs_approval",
  "provider_stopped",
  "tool_failed",
  "no_report",
  "error",
] as const;

export type SubagentFinishReason = (typeof SUBAGENT_FINISH_REASONS)[number];

type LimitedFinishReason = Exclude<SubagentFinishReason, "completed">;

const EXPLAINED: Record<LimitedFinishReason, { why: string; next: string }> = {
  cost_limit: {
    why: "it reached the cost limit for one run",
    next: "Send a follow-up assignment for what is left, narrower or on a cheaper model.",
  },
  output_limit: {
    why: "it reached its output token limit",
    next: "Ask for a shorter report, or split the assignment.",
  },
  step_limit: {
    why: "it used every step it is allowed in one run",
    next: "Send a follow-up assignment for what is left.",
  },
  time_limit: {
    why: "it ran out of time",
    next: "Split the assignment into smaller ones.",
  },
  input_limit: {
    why: "its context no longer fit the input limit",
    next: "Send less context, or start from fresh history.",
  },
  plan_limit: {
    why: "the plan budget is used up or unavailable",
    next: "Do not dispatch again until it resets. Tell the user.",
  },
  needs_approval: {
    why: "a tool needs approval",
    next: "Ask the user, then send the assignment again.",
  },
  provider_stopped: {
    why: "the model provider stopped the reply",
    next: "Reword the assignment, or use another model.",
  },
  tool_failed: {
    why: "a tool did not return a usable result",
    next: "Check what the tool was asked for before sending the assignment again.",
  },
  no_report: {
    why: "it ended without writing a report",
    next: "Read its thread, then send a narrower assignment.",
  },
  error: {
    why: "the run failed",
    next: "Read its thread before sending the assignment again.",
  },
};

/** One line for the orchestrator, or null when the run simply finished. */
export function describeSubagentFinish(
  reason: SubagentFinishReason,
  reported: boolean
): string | null {
  if (reason === "completed") return null;
  const { why, next } = EXPLAINED[reason];

  return reported
    ? `Wrapped up early because ${why}; its report says what is unfinished. ${next}`
    : `Stopped because ${why}. ${next}`;
}

/** What stopped the run, as the end of "Stopped because …". Null when it simply finished. */
export function subagentStopCause(reason: SubagentFinishReason): string | null {
  return reason === "completed" ? null : EXPLAINED[reason].why;
}

export function isSubagentFinishReason(value: unknown): value is SubagentFinishReason {
  return (
    typeof value === "string" && (SUBAGENT_FINISH_REASONS as readonly string[]).includes(value)
  );
}

/** A run that has to end. `draft` is unfinished writing worth keeping; it is never a report. */
export class SubagentStopError extends Error {
  readonly finishReason: LimitedFinishReason;
  readonly draft?: string;

  constructor(
    message: string,
    finishReason: LimitedFinishReason,
    options?: { draft?: string; cause?: unknown }
  ) {
    super(message, { cause: options?.cause });
    this.name = "SubagentStopError";
    this.finishReason = finishReason;
    this.draft = options?.draft;
  }
}
