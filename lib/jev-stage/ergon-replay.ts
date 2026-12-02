const sampleTicket = {
  id: "DEMO-42",
  title: "Verify the release candidate",
  status: "In Progress",
  updatedAt: "09:00",
};

export const ERGON_REPLAY_DESTINATIONS = ["Jev Stage", "Multiagent"] as const;
export const ERGON_REPLAY_SCENARIOS = ["quiet", "blocked"] as const;

export type ErgonReplayDestination = (typeof ERGON_REPLAY_DESTINATIONS)[number];
export type ErgonReplayScenario = (typeof ERGON_REPLAY_SCENARIOS)[number];

const quietTicket = { ...sampleTicket, updatedAt: "09:01" };
const blockedTicket = { ...quietTicket, status: "Blocked", updatedAt: "09:02" };

export function initialErgonReplayTicket() {
  return { ...sampleTicket };
}

export function createErgonReplay(scenario: ErgonReplayScenario) {
  const [before, after] =
    scenario === "quiet" ? [sampleTicket, quietTicket] : [quietTicket, blockedTicket];
  const keys = ["status", "updatedAt"] as const;
  const deltas = keys
    .filter((field) => before[field] !== after[field])
    .map((field) => ({ field, before: before[field], after: after[field] }));

  return { id: `${before.id}:${scenario}`, scenario, before, after, deltas };
}

export type ErgonReplay = ReturnType<typeof createErgonReplay>;

export function acceptErgonReplay(delivery: ErgonReplay, received: Set<string>): boolean {
  if (received.has(delivery.id)) return false;

  received.add(delivery.id);

  return true;
}

export function ergonReplayPrompt(destination: ErgonReplayDestination, event: ErgonReplay) {
  return JSON.stringify({
    destination,
    goal: "Follow the release candidate. Alert the owner if verification needs intervention.",
    ticketBefore: event.before,
    ticketAfter: event.after,
    fieldDeltas: event.deltas,
  });
}
