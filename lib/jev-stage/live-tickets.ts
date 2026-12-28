import type { JevStageBundle } from "./schema";
import type { StageTicket } from "./ergon-ticket";
import type { ErgonBoardBlock, ErgonWorkItem } from "@/lib/schemas/gen-ui";

import { ErgonTicketId } from "./ergon-tracking";
import { matchesBoard, ticketSnapshots, type TicketSnapshot } from "./ticket-snapshots";

import { ErgonPrioritySchema, ErgonStateTypeSchema } from "@/lib/schemas/gen-ui/ergon";

export type TicketReading = {
  byId: Map<string, StageTicket>;
  windows: Map<string, string[]>;
  at: number;
};

export function visibleTicketSources(bundle: JevStageBundle, visible: string) {
  const shown = new Set(visible.split(","));
  const { messages, widgets } = bundle.stage;
  const replies = new Map<string, TicketSnapshot[]>();
  const boards = new Map<string, TicketSnapshot>();
  const asOf = new Map<string, number>();

  for (const insight of bundle.insights) {
    const sources = ticketSnapshots(insight);

    if (!sources.length) continue;
    for (const source of sources) {
      if (source.boardId) boards.set(source.boardId, source);
    }
    const index = messages.findIndex(
      (message) => message.role === "user" && message.id === insight.turnId
    );
    const answer = index >= 0 ? messages[index + 1] : null;

    if (answer?.role === "assistant" && !answer.author) {
      asOf.set(answer.id, Math.max(...sources.map((s) => s.readAt)));
      if (shown.has(answer.id)) replies.set(answer.id, sources);
    }
  }

  const displayedIds = new Set<string>();
  const activeBoards = new Map<string, TicketSnapshot>();

  for (const widget of widgets) {
    if (!shown.has(widget.id) || widget.kind !== "block" || widget.block.type !== "ergon-board")
      continue;
    const source = boards.get(widget.id);

    if (source && matchesBoard(widget, source)) {
      activeBoards.set(widget.id, source);
      continue;
    }
    for (const item of widget.block.items) {
      if (item.source === "ticket" && ErgonTicketId.safeParse(item.id).success)
        displayedIds.add(item.id.toUpperCase());
    }
  }
  const snapshots = [...activeBoards.values(), ...[...replies.values()].flat()];

  return {
    displayedIds: [...displayedIds],
    queries: snapshots.map((source) => source.query),
    activeBoards,
    replies,
    asOf,
    snapshots,
    shown,
  };
}

export function windowRows(source: TicketSnapshot, reading?: TicketReading) {
  const ids =
    reading && reading.at >= source.readAt && reading.windows.get(JSON.stringify(source.query));

  return ids && reading
    ? ids.flatMap((id) => {
        const updatedAt = reading.byId.get(id)?.updatedAt;

        return updatedAt ? [{ id, updatedAt }] : [];
      })
    : source.issues;
}

export function nextTicketExpiry(sources: TicketSnapshot[], now: number, reading?: TicketReading) {
  let expiry = Infinity;

  for (const source of sources) {
    const duration = source.query.updatedWithinMinutes * 60_000;

    for (const time of [
      source.readAt,
      ...windowRows(source, reading).map((row) => Date.parse(row.updatedAt)),
    ]) {
      if (time + duration > now) expiry = Math.min(expiry, time + duration);
    }
  }

  return expiry;
}

function liveRows(source: TicketSnapshot, now: number, reading?: TicketReading) {
  const cutoff = now - source.query.updatedWithinMinutes * 60_000;

  return windowRows(source, reading).filter((row) => Date.parse(row.updatedAt) > cutoff);
}

function ticketBoard(
  block: ErgonBoardBlock,
  source: TicketSnapshot | undefined,
  now: number,
  reading?: TicketReading
): ErgonBoardBlock {
  const columns = [...block.columns];
  const originals = new Map(block.items.map((item) => [item.id.toUpperCase(), item]));
  const rows = source ? liveRows(source, now, reading) : block.items;
  const items = rows.flatMap((row): ErgonWorkItem[] => {
    const id = row.id.toUpperCase();
    const original = originals.get(id);
    const ticket = reading?.byId.get(id);

    if (!ticket || original?.source === "todo") return original ? [original] : [];
    const status = ticket.statusType;
    const stateType =
      columns.find((column) => column.label === ticket.status)?.id ??
      ErgonStateTypeSchema.safeParse(status).data ??
      (status === "completed" || status === "canceled"
        ? "done"
        : status === "started"
          ? "active"
          : status === "unstarted"
            ? "ready"
            : (original?.stateType ?? columns[0].id));

    if (!columns.some((column) => column.id === stateType))
      columns.push({ id: stateType, label: ticket.status });

    return [
      {
        ...original,
        source: "ticket",
        id: original?.id ?? id,
        title: ticket.title,
        state: ticket.status,
        stateType,
        priority: ErgonPrioritySchema.safeParse(ticket.priority?.toLowerCase()).data ?? "none",
        href: ticket.url,
      },
    ];
  });

  return { ...block, columns, items };
}

// Only the on-screen projection changes. Conversation, model inputs and saved layouts stay intact.
export function projectTickets(
  bundle: JevStageBundle,
  sources: ReturnType<typeof visibleTicketSources>,
  now: number,
  reading?: TicketReading
) {
  const { stage } = bundle;

  if (!sources.snapshots.length && !reading) return stage;
  const widgets = stage.widgets.map((widget) => {
    if (
      !sources.shown.has(widget.id) ||
      widget.kind !== "block" ||
      widget.block.type !== "ergon-board"
    )
      return widget;

    return {
      ...widget,
      block: ticketBoard(widget.block, sources.activeBoards.get(widget.id), now, reading),
    };
  });
  const messages = stage.messages.map((message) => {
    const snapshots = sources.replies.get(message.id);

    if (!snapshots) return message;
    const results = snapshots.map((source) => ({ source, rows: liveRows(source, now, reading) }));
    const changed = results.some(
      ({ source, rows }) =>
        now >= source.readAt + source.query.updatedWithinMinutes * 60_000 ||
        rows.length !== source.issues.length ||
        rows.some(
          (row, i) =>
            row.id !== source.issues[i].id ||
            Date.parse(row.updatedAt) !== Date.parse(source.issues[i].updatedAt)
        )
    );

    if (!changed) return message;
    const text = results
      .map(({ source, rows }) => {
        const minutes = source.query.updatedWithinMinutes;

        return `Matching tickets updated in the last ${minutes} ${minutes === 1 ? "minute" : "minutes"}: ${rows.map((row) => row.id).join(", ") || "none"}.`;
      })
      .join("\n\n");

    return { ...message, text };
  });

  return { ...stage, widgets, messages };
}
