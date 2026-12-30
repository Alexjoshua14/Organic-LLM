import type { UIMessage } from "ai";
import type { SubagentGoalMessageMetadata, SubagentReplyMessageMetadata } from "./messages";
import type { SubagentThreadStatus } from "./status";

import { withoutAssignmentMemories } from "./memory-context";
import { readSubagentContext } from "./context-items";
import { isSubagentFinishReason, subagentStopCause } from "./finish-reason";
import {
  SUBAGENT_GOAL_MESSAGE_SOURCE,
  SUBAGENT_REPLY_MESSAGE_SOURCE,
  subagentGoalBrief,
} from "./messages";

/** `readSubagentContext` refuses a context that names more messages than this. */
const MAX_HISTORY_MESSAGES = 30;

const CUT_OFF_CAUSE = "the run was cut off before it could report";

export type SubagentStop = {
  /** The assignment that stopped short. Null when its latest run simply finished. */
  goalId: string | null;
  /** The end of "Stopped because …". Null when the run never said. */
  cause: string | null;
  /** Whether carrying on is worth offering. */
  resumable: boolean;
};

const NOT_STOPPED: SubagentStop = { goalId: null, cause: null, resumable: false };

/**
 * Whether a subagent's latest run stopped short, from its effective status and newest messages.
 * A run that reported early because of a limit counts: its thread is `done`, yet work is left.
 */
export function readSubagentStop(
  status: SubagentThreadStatus,
  messages: ReadonlyArray<UIMessage>
): SubagentStop {
  if (status === "working") return NOT_STOPPED;
  const metadata = messages.at(-1)?.metadata as
    | (Partial<Omit<SubagentGoalMessageMetadata, "source">> &
        Partial<Omit<SubagentReplyMessageMetadata, "source">> & { source?: string })
    | undefined;
  const goalId = metadata?.goalId;

  if (typeof goalId !== "string") return NOT_STOPPED;
  // The assignment is the newest message, so its run was killed before it could write anything.
  if (metadata?.source === SUBAGENT_GOAL_MESSAGE_SOURCE)
    return status === "done" ? NOT_STOPPED : { goalId, cause: CUT_OFF_CAUSE, resumable: true };
  if (metadata?.source !== SUBAGENT_REPLY_MESSAGE_SOURCE) return NOT_STOPPED;
  const reason = isSubagentFinishReason(metadata.finishReason) ? metadata.finishReason : null;

  // Replies saved before finish reasons existed still say whether they failed.
  if (!reason) return metadata.failed ? { goalId, cause: null, resumable: true } : NOT_STOPPED;
  if (reason === "completed") return NOT_STOPPED;

  // Nothing here can approve a tool call, so a resumed run would stop at the same place.
  return { goalId, cause: subagentStopCause(reason), resumable: reason !== "needs_approval" };
}

export function isResumedAssignment(message: UIMessage): boolean {
  return (message.metadata as Partial<SubagentGoalMessageMetadata> | undefined)?.resumed === true;
}

/**
 * The turn that carries a stopped assignment on. It keeps the assignment's goal id, access and
 * attached context, so the same row goes live again with the same permissions. It repeats the
 * brief because compaction drops the oldest messages first.
 */
export function buildSubagentResumeMessage(args: {
  id: string;
  /** The message that first gave the assignment. */
  original: UIMessage;
  /** The thread's newest messages, in order. */
  recent: ReadonlyArray<UIMessage>;
  cause: string | null;
}): UIMessage<SubagentGoalMessageMetadata> {
  const original = withoutAssignmentMemories(args.original);
  const metadata = original.metadata as SubagentGoalMessageMetadata;
  const context = readSubagentContext(original);
  const brief = subagentGoalBrief(original);
  const ofThisGoal = args.recent.filter(
    (message) => (message.metadata as { goalId?: string } | undefined)?.goalId === metadata.goalId
  );
  const messageIds = context
    ? [
        ...new Set([
          ...context.history.messageIds,
          args.original.id,
          ...ofThisGoal.map(({ id }) => id),
        ]),
      ].slice(-MAX_HISTORY_MESSAGES)
    : [];

  return {
    id: args.id,
    role: "user",
    metadata: {
      ...metadata,
      brief,
      resumed: true,
      ...(context
        ? { subagentContext: { ...context, history: { mode: "continue", messageIds } } }
        : {}),
    },
    parts: [
      {
        type: "text",
        text: [
          args.cause
            ? `Continue your assignment from where you stopped. You stopped because ${args.cause}. Your limits are fresh.`
            : "Continue your assignment from where you stopped. Your limits are fresh.",
          `The assignment:\n${brief}`,
          "Your earlier tool results and any unfinished draft are above. Long results may be shortened, so read a source again only when you need the missing part. Do not repeat an action that already went through.",
          "Finish what is left, then return one complete report that includes what you had already found.",
        ].join("\n\n"),
      },
    ],
  };
}
