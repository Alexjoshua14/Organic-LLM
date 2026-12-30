import type {
  ErgonTaskSummary,
  ErgonTasksToolOutput,
  ManageTasksInput,
} from "@/lib/schemas/ergon-tasks";
import type { TaskWithCategory } from "@/lib/ergon/types";
import type { TaskInsert, TaskPatch } from "@/lib/schemas/tasks";

import {
  confirmWrite,
  optionalText,
  PENDING_WRITE_GUIDANCE,
  placeholderError,
  placeholderField,
  writeReceiptsEnabled,
} from "@/lib/llm/write-receipts";

type TaskDraft = NonNullable<ManageTasksInput["tasks"]>[number];

/** Data-layer functions the tool needs; injected so the executor stays testable. */
export type ManageTasksDeps = {
  createTask: (input: TaskInsert) => Promise<TaskWithCategory>;
  updateTask: (id: string, patch: TaskPatch) => Promise<TaskWithCategory>;
  completeTask: (id: string) => Promise<TaskWithCategory>;
  listTasks: () => Promise<TaskWithCategory[]>;
  resolveOrCreateCategoryByName: (name: string) => Promise<{ id: string; name: string }>;
};

/** Date-only planned input becomes a noon timestamp with planned_has_time = false. */
function plannedDateToTimestamp(isoDate: string): string {
  return `${isoDate}T12:00:00.000Z`;
}

function toSummary(task: TaskWithCategory): ErgonTaskSummary {
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    priority: task.priority ?? null,
    due_date: task.due_date ?? null,
    planned_at: task.planned_at ?? null,
    category_name: task.category?.name ?? null,
    is_active: task.is_active === true,
  };
}

async function draftToInsert(draft: TaskDraft, deps: ManageTasksDeps): Promise<TaskInsert> {
  const insert: TaskInsert = { title: draft.title, tags: [] };

  if (optionalText(draft.notes)) insert.notes = draft.notes;
  if (draft.priority) insert.priority = draft.priority;
  if (draft.mental_effort) insert.mental_effort = draft.mental_effort;
  if (draft.est_minutes != null) insert.est_minutes = draft.est_minutes;
  if (draft.due_date) insert.due_date = draft.due_date;

  if (draft.planned_date) {
    insert.planned_at = plannedDateToTimestamp(draft.planned_date);
    insert.planned_has_time = false;
  }

  if (draft.category_name?.trim()) {
    const category = await deps.resolveOrCreateCategoryByName(draft.category_name);

    insert.category_id = category.id;
  }

  return insert;
}

async function draftToPatch(draft: Partial<TaskDraft>, deps: ManageTasksDeps): Promise<TaskPatch> {
  const patch: TaskPatch = {};

  if (draft.title) patch.title = draft.title;
  if (draft.notes !== undefined) patch.notes = draft.notes;
  if (draft.priority) patch.priority = draft.priority;
  if (draft.mental_effort) patch.mental_effort = draft.mental_effort;
  if (draft.est_minutes != null) patch.est_minutes = draft.est_minutes;
  if (draft.due_date) patch.due_date = draft.due_date;

  if (draft.planned_date) {
    patch.planned_at = plannedDateToTimestamp(draft.planned_date);
    patch.planned_has_time = false;
  }

  if (draft.category_name?.trim()) {
    const category = await deps.resolveOrCreateCategoryByName(draft.category_name);

    patch.category_id = category.id;
  }

  return patch;
}

function applyFilter(
  tasks: TaskWithCategory[],
  filter: ManageTasksInput["filter"]
): TaskWithCategory[] {
  if (!filter) return tasks;

  const search = filter.search?.trim().toLowerCase();
  const categoryName = filter.category_name?.trim().toLowerCase();

  return tasks.filter((task) => {
    if (filter.status && task.status !== filter.status) return false;

    if (categoryName && (task.category?.name?.toLowerCase() ?? "") !== categoryName) {
      return false;
    }

    if (search) {
      const inTitle = task.title.toLowerCase().includes(search);
      const inNotes = task.notes?.toLowerCase().includes(search) ?? false;

      if (!inTitle && !inNotes) return false;
    }

    return true;
  });
}

/** A written row and the fields that were sent for it. */
type Written = { row: TaskWithCategory; sent: TaskInsert | TaskPatch };

const TIMESTAMP_FIELDS = new Set(["planned_at", "completed_at"]);

function mismatchedFields(task: TaskWithCategory, sent: Written["sent"]): string[] {
  const stored = task as unknown as Record<string, unknown>;

  return Object.entries(sent)
    .filter(([field, value]) => {
      // Tags are never set by this tool.
      if (value === undefined || field === "tags") return false;

      const actual = stored[field] ?? null;

      if (TIMESTAMP_FIELDS.has(field) && typeof value === "string") {
        return Date.parse(String(actual)) !== Date.parse(value);
      }

      return actual !== value;
    })
    .map(([field]) => field);
}

/** Read every written task back through the same signed-in user, with one list call. */
async function receiptsFor(written: Written[], deps: ManageTasksDeps) {
  if (!writeReceiptsEnabled()) return {};

  let stored: Promise<TaskWithCategory[]> | undefined;
  const receipts = await Promise.all(
    written.map(({ row, sent }) =>
      confirmWrite({
        store: "ergon",
        id: row.id,
        read: async () => (await (stored ??= deps.listTasks())).find((t) => t.id === row.id),
        mismatched: (task) => mismatchedFields(task, sent),
        timestamp: (task) => task.updated_at,
      })
    )
  );

  return {
    receipts,
    ...(receipts.some((r) => r.status === "pending") ? { guidance: PENDING_WRITE_GUIDANCE } : {}),
  };
}

/**
 * Refuse placeholder text before anything, categories included, is written. Empty notes are not a
 * placeholder: a new task goes without them, and an update clears them.
 */
function placeholderDraft(drafts: Partial<TaskDraft>[]): string | null {
  for (const draft of drafts) {
    const field = placeholderField({ title: draft.title, notes: optionalText(draft.notes) });

    if (field) return field;
  }

  return null;
}

function errorOutput(
  action: ErgonTasksToolOutput["action"],
  message: string
): ErgonTasksToolOutput {
  return { kind: "ergon-tasks", action, tasks: [], count: 0, error: message };
}

/**
 * Server-side executor for the Aion `manage_tasks` tool.
 * Pure orchestration over injected data-layer deps; returns a compact, card-renderable result.
 */
export async function executeManageTasks(
  input: ManageTasksInput,
  deps: ManageTasksDeps
): Promise<ErgonTasksToolOutput> {
  try {
    switch (input.command) {
      case "CREATE_TASKS": {
        const drafts = input.tasks ?? [];

        if (drafts.length === 0) {
          return errorOutput("error", "CREATE_TASKS requires at least one task.");
        }

        const empty = placeholderDraft(drafts);

        if (empty) return errorOutput("error", placeholderError(empty));

        const written: Written[] = [];

        for (const draft of drafts) {
          const insert = await draftToInsert(draft, deps);

          written.push({ row: await deps.createTask(insert), sent: insert });
        }

        const created = written.map(({ row }) => row);

        return {
          kind: "ergon-tasks",
          action: "created",
          tasks: created.map(toSummary),
          count: created.length,
          ...(await receiptsFor(written, deps)),
        };
      }

      case "UPDATE_TASK": {
        if (!input.task_id) {
          return errorOutput("error", "UPDATE_TASK requires task_id. Use LIST_TASKS to find it.");
        }

        const empty = placeholderDraft([input.patch ?? {}]);

        if (empty) return errorOutput("error", placeholderError(empty));

        const patch = await draftToPatch(input.patch ?? {}, deps);
        const row = await deps.updateTask(input.task_id, patch);

        return {
          kind: "ergon-tasks",
          action: "updated",
          tasks: [toSummary(row)],
          count: 1,
          ...(await receiptsFor([{ row, sent: patch }], deps)),
        };
      }

      case "COMPLETE_TASK": {
        if (!input.task_id) {
          return errorOutput("error", "COMPLETE_TASK requires task_id. Use LIST_TASKS to find it.");
        }

        const row = await deps.completeTask(input.task_id);

        return {
          kind: "ergon-tasks",
          action: "completed",
          tasks: [toSummary(row)],
          count: 1,
          ...(await receiptsFor([{ row, sent: { status: "done" } }], deps)),
        };
      }

      case "LIST_TASKS": {
        const all = await deps.listTasks();
        const filtered = applyFilter(all, input.filter);

        return {
          kind: "ergon-tasks",
          action: "listed",
          tasks: filtered.map(toSummary),
          count: filtered.length,
        };
      }

      default:
        return errorOutput("error", "Unknown command.");
    }
  } catch (error) {
    return errorOutput(
      input.command === "LIST_TASKS"
        ? "listed"
        : input.command === "CREATE_TASKS"
          ? "created"
          : input.command === "COMPLETE_TASK"
            ? "completed"
            : "updated",
      error instanceof Error ? error.message : "Failed to manage tasks."
    );
  }
}
