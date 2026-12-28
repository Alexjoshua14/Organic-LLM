import type { JevStageToolTrace, JevStageTurnInsight } from "./schema";
import type { StageWidget } from "@/lib/stage/schema";

import { z } from "zod";

import { ErgonTicketId, TicketWindowSchema, MAX_DISPLAYED_TICKETS } from "./ergon-tracking";

const Rows = z
  .array(
    z.object({
      id: ErgonTicketId.transform((id) => id.toUpperCase()),
      updatedAt: z
        .string()
        .max(40)
        .refine((value) => Number.isFinite(Date.parse(value))),
    })
  )
  .max(MAX_DISPLAYED_TICKETS);
const Snapshot = z.object({
  issues: Rows,
  readAt: z.number().int().positive(),
  boardId: z.string().optional(),
});

export type TicketSnapshot = z.infer<typeof Snapshot> & {
  query: z.infer<typeof TicketWindowSchema>;
};

// Store a bounded, replayable reading in the existing trace. A clipped text preview can't be
// replayed safely. Keep the full connector response for the model, never parse generated prose.
export function windowTrace(name: string, input: unknown, result: unknown) {
  if (name !== "ergon_list_issues") return;
  const query = TicketWindowSchema.safeParse(input);
  const output = z.object({ issues: Rows }).safeParse(result);

  if (!query.success || !output.success) return;

  return {
    args: JSON.stringify(query.data),
    output: JSON.stringify({ ...output.data, readAt: Date.now() }),
  };
}

function snapshot(tool: JevStageToolTrace): TicketSnapshot | undefined {
  if (!tool.ok || tool.name !== "ergon_list_issues" || !tool.output) return;
  try {
    const query = TicketWindowSchema.parse(JSON.parse(tool.args));

    return { query, ...Snapshot.parse(JSON.parse(tool.output)) };
  } catch {
    // Legacy, failed and truncated traces have no reliable source.
    return;
  }
}

export function ticketSnapshots(insight: JevStageTurnInsight) {
  const latest = new Map<string, TicketSnapshot>();

  for (const event of insight.trace ?? []) {
    if (event.kind !== "hop.tool") continue;
    const source = snapshot(event.tool);

    if (source) latest.set(JSON.stringify(source.query), source);
  }

  return [...latest.values()];
}

export function matchesBoard(widget: StageWidget, source: TicketSnapshot) {
  if (widget.kind !== "block" || widget.block.type !== "ergon-board") return false;
  const ids = new Set(source.issues.map((row) => row.id));

  return (
    widget.block.items.length === ids.size &&
    widget.block.items.every((item) => item.source === "ticket" && ids.has(item.id.toUpperCase()))
  );
}

// Bind only a board produced by this turn, and only when its complete membership matches.
// Never infer a relationship from titles, a partial overlap, or a board from another turn.
export function bindTicketBoards(insight: JevStageTurnInsight, changed: StageWidget[]) {
  if (!insight.trace || !changed.length) return insight;
  const sources = ticketSnapshots(insight);

  if (!sources.length) return insight;

  return {
    ...insight,
    trace: insight.trace.map((event) => {
      if (event.kind !== "hop.tool") return event;
      const source = snapshot(event.tool);

      if (!source) return event;
      const matches = changed.filter((widget) => matchesBoard(widget, source));

      if (
        matches.length !== 1 ||
        sources.filter((other) => matchesBoard(matches[0], other)).length !== 1
      )
        return event;
      const { issues, readAt } = source;

      return {
        ...event,
        tool: { ...event.tool, output: JSON.stringify({ issues, readAt, boardId: matches[0].id }) },
      };
    }),
  };
}
