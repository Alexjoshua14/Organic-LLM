import { describe, expect, test } from "bun:test";

import {
  acceptErgonReplay,
  createErgonReplay,
  ergonReplayPrompt,
  initialErgonReplayTicket,
} from "@/lib/jev-stage/ergon-replay";

describe("Ergon heartbeat replay", () => {
  test("preserves event-time snapshots across successive edits", () => {
    const quiet = createErgonReplay("quiet");
    const blocked = createErgonReplay("blocked");

    expect(quiet.before).toEqual(initialErgonReplayTicket());
    expect(quiet.deltas.map(({ field }) => field)).toEqual(["updatedAt"]);
    expect(blocked.before).toEqual(quiet.after);
    expect(blocked.deltas).toContainEqual({
      field: "status",
      before: "In Progress",
      after: "Blocked",
    });
    expect(JSON.parse(ergonReplayPrompt("Multiagent", blocked))).toMatchObject({
      destination: "Multiagent",
      ticketBefore: blocked.before,
      ticketAfter: blocked.after,
      fieldDeltas: blocked.deltas,
    });
  });

  test("deduplicates replay by stable event ID for each watch", () => {
    const watch = new Set<string>();

    expect(acceptErgonReplay(createErgonReplay("quiet"), watch)).toBe(true);
    expect(acceptErgonReplay(createErgonReplay("quiet"), watch)).toBe(false);
    expect(acceptErgonReplay(createErgonReplay("blocked"), watch)).toBe(true);
    expect(acceptErgonReplay(createErgonReplay("quiet"), watch)).toBe(false);
    expect(acceptErgonReplay(createErgonReplay("quiet"), new Set())).toBe(true);
  });
});
