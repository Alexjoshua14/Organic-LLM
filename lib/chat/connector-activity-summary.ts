import type { ConnectorTally } from "./connector-activity";
import type { ConnectorActivityEntry } from "./connector-activity-groups";

/** Name tickets up to this many; beyond it a count is easier to read. */
const NAMED_TICKETS = 3;

export type SummarySegment =
  | { kind: "text"; text: string }
  | { kind: "count"; value: number }
  | { kind: "ticket"; id: string };

export type SummaryClause = {
  /** Stays the same while its total grows, so the count can continue from where it was. */
  id: string;
  status: ConnectorActivityEntry["status"];
  write: boolean;
  segments: SummarySegment[];
};

const text = (value: string): SummarySegment => ({ kind: "text", text: value });

/** One call in its own words, with its ticket as a separate segment. */
function callSegments({ summary, ticket }: ConnectorActivityEntry): SummarySegment[] {
  return ticket && summary.endsWith(ticket.id)
    ? [text(summary.slice(0, -ticket.id.length)), { kind: "ticket", id: ticket.id }]
    : [text(summary)];
}

/** Items without an id cannot be compared, so each one counts. */
function countUnique(tallies: ConnectorTally[]): number {
  const keys = tallies.flatMap((tally) => tally.keys);
  const known = keys.filter((key) => key !== undefined);

  return new Set(known).size + keys.length - known.length;
}

function tallySegments(entries: ConnectorActivityEntry[], tallies: ConnectorTally[]) {
  const [first] = tallies;

  if (!first) return [];
  if (!first.counted) {
    if (entries.length === 1) return callSegments(entries[0]!);

    const ids = [
      ...new Set(tallies.flatMap(({ keys }) => keys.filter((key) => key !== undefined))),
    ];

    if (ids.length <= NAMED_TICKETS) {
      return ids.flatMap((id, index): SummarySegment[] => [
        text(index === 0 ? `${first.past} ` : index === ids.length - 1 ? " and " : ", "),
        { kind: "ticket", id },
      ]);
    }
  } else if (
    entries.length === 1 &&
    !entries[0]!.summary.startsWith(`${first.past} ${first.keys.length} `)
  ) {
    // A single read names its subject ("Read the document") instead of counting to one.
    return callSegments(entries[0]!);
  }

  const total = countUnique(tallies);
  const past = tallies.every((tally) => tally.past === first.past) ? first.past : "Found";
  const scope = tallies.every((tally) => tally.scope === first.scope) ? (first.scope ?? "") : "";

  return [
    text(`${past} `),
    { kind: "count", value: total } as const,
    text(` ${total === 1 ? first.singular : first.plural}${scope}`),
  ];
}

/**
 * Condenses a card's settled calls into clauses, in the order each kind first appeared.
 * Failed and unconfirmed calls are never folded into a total.
 */
export function summarizeConnectorActivity(entries: ConnectorActivityEntry[]): SummaryClause[] {
  const groups = new Map<string, ConnectorActivityEntry[]>();

  for (const entry of entries) {
    if (entry.status === "preparing" || entry.status === "running") continue;

    const id = entry.tally ? `tally:${entry.tally.kind}` : `${entry.status}:${entry.summary}`;
    const group = groups.get(id);

    if (group) group.push(entry);
    else groups.set(id, [entry]);
  }

  return [...groups].map(([id, group], index) => {
    const tallies = group.flatMap(({ tally }) => tally ?? []);
    const segments = tallies.length ? tallySegments(group, tallies) : callSegments(group[0]!);
    const [lead] = segments;

    if (index > 0 && lead?.kind === "text") {
      segments[0] = text(lead.text.charAt(0).toLowerCase() + lead.text.slice(1));
    }

    return { id, status: group[0]!.status, write: group[0]!.write, segments };
  });
}
