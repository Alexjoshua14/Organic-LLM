import type { ToolSet } from "ai";

/**
 * Whether a turn's connected-app writes landed. The trace's `ok` flag can't answer this: Ergon and
 * task failures return `{ error }` without `ok: false`, and an uncertain save looks the same.
 */
export type JevAppWrite = { status: "confirmed" | "unconfirmed"; tool: string };

/** Replaces "please try again" when an app may already have applied the change. */
export const JEV_APP_WRITE_UNCONFIRMED =
  "I couldn’t confirm that the app change was saved. Check the app before trying again.";

export const JEV_APP_WRITE_SAVED = "The app change was already saved, so don’t send it again.";

type Fields = Record<string, unknown>;
type AppWriteTool = {
  /** Spoken when the turn wrote nothing else. States only what the tool confirmed. */
  line: string;
  /** Input that reads instead of writing, for tools that do both. */
  reads?: (input: Fields) => boolean;
  /** Positive evidence in the settled output. A missing error is not evidence. */
  confirms: (output: Fields, input: Fields) => boolean;
};

const TASK_ACTIONS: Record<string, string> = {
  CREATE_TASKS: "created",
  UPDATE_TASK: "updated",
  COMPLETE_TASK: "completed",
};
const PREP_ACTIONS: Record<string, [action: string, saved: string]> = {
  UPSERT_RECIPE: ["upserted", "recipes"],
  PLACE_MEAL: ["placed", "placements"],
  SET_LEFTOVER: ["leftover", "placements"],
};
/** Remy commands that throw unless saved. Its updates and removals succeed on a missing row. */
const MISE_CONFIRMED = new Set([
  "INITIATE_PLAN",
  "SET_TIMELINE",
  "UPSERT_RECIPES",
  "UPSERT_INGREDIENTS",
]);

function fields(value: unknown): Fields {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {};
}

function hasText(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

/** Every returned row carries its stored id. */
function savedRows(value: unknown, count: number): boolean {
  return (
    count > 0 &&
    Array.isArray(value) &&
    value.length === count &&
    value.every((row) => hasText(fields(row).id))
  );
}

/** Tools missing here never count as writes, so a new write tool must state its own evidence. */
const APP_WRITES: Record<string, AppWriteTool> = {
  ergon_save_issue: {
    line: "I saved that ticket in Ergon.",
    confirms: (output) => hasText(output.identifier) || hasText(output.id),
  },
  ergon_save_comment: {
    line: "I posted that comment in Ergon.",
    confirms: (output) => hasText(output.id),
  },
  // The session and node are saved before these return; only the article is still generating.
  create_rabbit_hole: {
    line: "I started that rabbit hole.",
    confirms: (output) => output.ok === true && hasText(output.sessionId) && hasText(output.nodeId),
  },
  create_rabbit_hole_node: {
    line: "I added that branch to the rabbit hole.",
    confirms: (output) => output.ok === true && hasText(output.sessionId) && hasText(output.nodeId),
  },
  create_strata_page: {
    line: "I created that Strata page.",
    confirms: (output) => output.ok === true && hasText(output.pageId),
  },
  rename_strata_page: {
    line: "I renamed that Strata page.",
    confirms: (output) => output.ok === true && hasText(output.pageId),
  },
  replace_strata_section: {
    line: "I updated that Strata section.",
    confirms: (output) => output.ok === true && hasText(output.pageId) && hasText(output.section),
  },
  mise_plan: {
    line: "I saved that Remy event plan.",
    reads: (input) => fields(input.command).type === "SHOW_VIEW",
    confirms: (output, input) =>
      output.ok === true &&
      hasText(output.eventId) &&
      MISE_CONFIRMED.has(String(fields(input.command).type)),
  },
  manage_tasks: {
    line: "I saved that to your tasks.",
    reads: (input) => input.command === "LIST_TASKS",
    confirms: (output, input) =>
      hasText(output.action) &&
      output.action === TASK_ACTIONS[String(input.command)] &&
      savedRows(
        output.tasks,
        input.command === "CREATE_TASKS" ? (Array.isArray(input.tasks) ? input.tasks.length : 0) : 1
      ),
  },
  prep_plan: {
    line: "I saved that to your meal plan.",
    reads: (input) => ["LIST_WEEK", "LIST_LIBRARY"].includes(String(input.command)),
    confirms: (output, input) => {
      const [action, saved] = PREP_ACTIONS[String(input.command)] ?? [];

      return !!action && !!saved && output.action === action && savedRows(output[saved], 1);
    },
  },
};

function writeTool(name: string): AppWriteTool | undefined {
  return Object.hasOwn(APP_WRITES, name) ? APP_WRITES[name] : undefined;
}

/** Null for reads and for tools that are not known writes. */
export function appWriteStatus(
  name: string,
  rawInput: unknown,
  rawOutput: unknown
): JevAppWrite["status"] | null {
  const write = writeTool(name);
  const input = fields(rawInput);

  if (!write || write.reads?.(input)) return null;
  const output = fields(rawOutput);
  const failed =
    !!output.error || output.isError === true || output.ok === false || output.success === false;

  return !failed && write.confirms(output, input) ? "confirmed" : "unconfirmed";
}

/**
 * Record app writes as they run. Results are read here, not from the finished SDK steps, because
 * an aborted stream loses its steps after the write has landed. A write counts as unconfirmed from
 * the moment it starts, which covers one that throws or is still running at the abort. A call that
 * waits for approval never runs, so it is never recorded.
 */
export function trackAppWrites(tools: ToolSet): {
  tools: ToolSet;
  result: () => JevAppWrite | null;
} {
  const writes: JevAppWrite[] = [];
  const tracked = Object.fromEntries(
    Object.entries(tools).map(([name, value]) => {
      const execute = value.execute;

      if (!writeTool(name) || typeof execute !== "function") return [name, value];

      return [
        name,
        {
          ...value,
          execute: async (...args: Parameters<typeof execute>) => {
            if (appWriteStatus(name, args[0], undefined) === null) return execute(...args);
            const write: JevAppWrite = { status: "unconfirmed", tool: name };

            writes.push(write);
            const output = await execute(...args);

            write.status = appWriteStatus(name, args[0], output) ?? "unconfirmed";

            return output;
          },
        },
      ];
    })
  ) as ToolSet;

  return {
    tools: tracked,
    // One unconfirmed write outranks any confirmed ones: the user still has something to check.
    result: () => {
      const write = writes.find((entry) => entry.status === "unconfirmed") ?? writes.at(-1);

      return write ? { ...write } : null;
    },
  };
}

export function appWriteLine(name: string | undefined): string | null {
  return (name && writeTool(name)?.line) || null;
}
