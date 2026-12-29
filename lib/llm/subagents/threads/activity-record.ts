import type { ActivityCall } from "@/lib/arcadia/multitask/activity";

import { summarizeToolCall } from "./activity-summary";

/** What the board may show of one assignment's tool calls. Replaced when the next one starts. */
export type SubagentActivityRecord = {
  goalId: string;
  /** Latest calls, in the order they started. */
  calls: ActivityCall[];
  /** Calls dropped to keep the record bounded. */
  earlierCalls: number;
};

/**
 * `claim` replaces whatever an earlier assignment left; other writes apply only while this
 * assignment still holds the record. Resolves false when recording should stop, throws when a
 * later attempt could succeed.
 */
export type SaveSubagentActivity = (
  record: SubagentActivityRecord,
  claim: boolean
) => Promise<boolean>;

export const SUBAGENT_ACTIVITY_MAX_CALLS = 50;

/** Longest a finished run waits for its last activity write. */
export const SUBAGENT_ACTIVITY_FLUSH_MS = 2_000;

type ToolCallEvent = { toolCall: { toolCallId: string; toolName: string; input: unknown } };

export type SubagentToolHooks = {
  onToolExecutionStart: (event: ToolCallEvent) => void;
  onToolExecutionEnd: (
    event: ToolCallEvent & {
      toolOutput:
        | { type: "tool-result"; output: unknown }
        | { type: "tool-error"; error?: unknown };
    }
  ) => void;
};

/**
 * Records an assignment's tool calls as they start and finish. Writes go out one at a time and
 * carry the whole record, so they cannot land out of order and a slow one is simply superseded.
 * The hooks return before any write, because the SDK waits for them. Nothing here can fail a run.
 */
export function createActivityRecorder(args: {
  goalId: string;
  save: SaveSubagentActivity;
  /** The record a resumed assignment already has. Its calls stay on the board. */
  previous?: SubagentActivityRecord | null;
  flushMs?: number;
}): SubagentToolHooks & { flush: () => Promise<void> } {
  const previous = args.previous?.goalId === args.goalId ? args.previous : null;
  const calls = new Map<string, ActivityCall>(
    previous?.calls.map((call) => [
      call.id,
      call.pending ? { ...call, pending: undefined, unfinished: true } : call,
    ])
  );
  let earlierCalls = previous?.earlierCalls ?? 0;
  let claimed = false;
  let stopped = false;
  let dirty = false;
  let writing: Promise<void> | null = null;

  async function write() {
    while (dirty && !stopped) {
      dirty = false;
      try {
        const saved = await args.save(
          { goalId: args.goalId, calls: [...calls.values()], earlierCalls },
          !claimed
        );

        if (saved) claimed = true;
        else stopped = true;
      } catch {
        // Keep the change; the next call or the final flush tries again.
        dirty = true;
        break;
      }
    }
    writing = null;
  }

  function schedule() {
    dirty = true;
    if (!stopped) writing ??= write();
  }

  function put(call: ActivityCall) {
    // A finish for a call already dropped must not bring it back as the newest one.
    if (!call.pending && !calls.has(call.id)) return;
    calls.set(call.id, call);
    if (calls.size > SUBAGENT_ACTIVITY_MAX_CALLS) {
      calls.delete(calls.keys().next().value!);
      earlierCalls += 1;
    }
    schedule();
  }

  async function drain() {
    await writing;
    if (dirty && !stopped) {
      schedule();
      await writing;
    }
  }

  schedule();

  return {
    onToolExecutionStart: ({ toolCall }) => put(summarizeToolCall(toolCall, { state: "pending" })),
    onToolExecutionEnd: ({ toolCall, toolOutput }) =>
      put(
        summarizeToolCall(
          toolCall,
          toolOutput.type === "tool-result"
            ? { state: "returned", output: toolOutput.output }
            : { state: "threw" }
        )
      ),
    flush: async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;

      await Promise.race([
        drain(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, args.flushMs ?? SUBAGENT_ACTIVITY_FLUSH_MS);
        }),
      ]);
      clearTimeout(timer);
    },
  };
}
