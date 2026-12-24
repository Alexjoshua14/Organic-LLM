import { describe, expect, test } from "bun:test";

import { buildExpeditionParty } from "@/app/sandbox/prototypes/jev-stage/_components/orchestration-map/orchestration-party";
import {
  expeditionStations,
  projectCell,
  TERRAIN,
} from "@/app/sandbox/prototypes/jev-stage/_components/orchestration-map/expedition-layout";
import { emptyStageState } from "@/lib/stage/schema";

describe("jev-stage orchestration party", () => {
  test("the terrain has one distinct projection per tile and fits the field", () => {
    const points = TERRAIN.map(({ point }) => point);
    expect(new Set(points.map(({ x, y }) => x + ":" + y)).size).toBe(49);
    expect(points.every(({ x, y }) => x > 0 && x < 100 && y > 0 && y < 100)).toBe(true);
    expect(projectCell({ col: 0, row: 0 })).toEqual({ x: 50, y: 50 });
  });

  test("empty stage stays empty with only Organic resting", () => {
    const party = buildExpeditionParty({
      stage: emptyStageState(),
      organicState: "idle",
      organicStatus: "Resting",
      submittedMessage: null,
      liveTrace: [],
      insights: [],
      approvals: [],
      interruptionNeedsAction: false,
      turnWorking: false,
      turnFailed: false,
    });

    expect(party.phase).toBe("empty");
    expect(party.members).toHaveLength(1);
    expect(party.members[0]?.id).toBe("organic");
    expect(party.handoffs).toHaveLength(0);
    expect(party.traces).toHaveLength(0);
    expect(party.focusedDefaultId).toBeNull();
    const field = expeditionStations(party.members, party.focusedDefaultId);
    expect(field).toHaveLength(1);
    expect(field[0]?.point).toEqual({ x: 50, y: 50 });
    expect(field[0]?.member.id).toBe("organic");
  });

  test("real specialists and designer form a party with handoffs", () => {
    const stage = emptyStageState();
    const specialistId = "11111111-1111-4111-8111-111111111111";
    const designId = "22222222-2222-4222-8222-222222222222";

    stage.subagents = [
      {
        id: specialistId,
        name: "Mira",
        goal: "Draft the ticket brief",
        status: "working",
        startedAt: new Date().toISOString(),
        result: null,
        memory: false,
        webSearch: false,
      },
    ];
    stage.design = {
      id: designId,
      status: "working",
      phase: "working",
      startedAt: new Date().toISOString(),
      brief: "Lay out the answer on Stage",
    };

    const party = buildExpeditionParty({
      stage,
      organicState: "working",
      organicStatus: "Orchestrating",
      submittedMessage: "Plan the expedition",
      liveTrace: [
        {
          kind: "action",
          t: 12,
          action: "specialists",
          via: "jev",
          reason: "Need a specialist for the brief",
        },
        {
          kind: "hop.start",
          t: 20,
          hopId: "hop-1",
          operation: "orchestrate",
          action: "orchestrate",
          model: "test",
        },
        {
          kind: "hop.tool",
          t: 30,
          hopId: "hop-1",
          tool: {
            name: "dispatch_subagent",
            args: "{}",
            result: "queued",
            ok: true,
            effect: "Specialist dispatched",
          },
        },
      ],
      insights: [],
      approvals: [],
      interruptionNeedsAction: false,
      turnWorking: true,
      turnFailed: false,
    });

    expect(party.phase).toBe("active");
    expect(party.members.map((m) => m.role).sort()).toEqual(["designer", "organic", "specialist"]);
    expect(party.members.find((m) => m.id === specialistId)?.assignment).toBe(
      "Draft the ticket brief"
    );
    expect(party.handoffs.some((h) => h.toId === specialistId)).toBe(true);
    expect(party.handoffs.some((h) => h.toId === "designer")).toBe(true);
    expect(party.traces.some((t) => t.kind === "handoff")).toBe(true);
    expect(party.focusedDefaultId).toBe(specialistId);
    const members = [
      ...party.members,
      ...Array.from({ length: 8 }, (_, i) => ({
        ...party.members[2]!,
        id: "worker-" + i,
        name: "Agent " + i,
      })),
    ];
    const positions = expeditionStations(members, "worker-7");
    expect(positions).toHaveLength(7);
    expect(positions[0]?.member.id).toBe("organic");
    expect(positions.at(-1)?.member.id).toBe("worker-7");
    expect(positions).toEqual(expeditionStations(members, "worker-7"));
    expect(new Set(positions.map(({ point }) => point.x + ":" + point.y)).size).toBe(7);
    expect(
      positions.every(({ cell }) =>
        TERRAIN.some((tile) => tile.row === cell.row && tile.col === cell.col)
      )
    ).toBe(true);
    expect(members).toHaveLength(11);
  });

  test("approvals surface as decisions needing input", () => {
    const party = buildExpeditionParty({
      stage: emptyStageState(),
      organicState: "blocked",
      organicStatus: "Waiting",
      submittedMessage: "Create the ticket",
      liveTrace: [],
      insights: [],
      approvals: [
        {
          id: "appr-1",
          version: 1,
          requestId: "turn-1",
          idempotencyKey: "269b9cec-516d-4df2-9cf9-324fca2da73a",
          title: "Create Ergon ticket",
          detail: "Open COA follow-up",
          reason: "Consequential write",
          estimatedUsd: 0.12,
        },
      ],
      interruptionNeedsAction: false,
      turnWorking: false,
      turnFailed: false,
    });

    expect(party.phase).toBe("awaiting");
    const decision = party.members.find((m) => m.role === "decision");

    expect(decision?.needsInput).toBe(true);
    expect(decision?.assignment).toContain("Open COA");
    expect(party.focusedDefaultId).toBe(decision!.id);
    expect(party.traces.some((t) => t.kind === "decision")).toBe(true);
  });

  test("failed and paused phases stay truthful", () => {
    const failed = buildExpeditionParty({
      stage: emptyStageState(),
      organicState: "blocked",
      organicStatus: "Failed",
      submittedMessage: "Try again",
      liveTrace: [],
      insights: [],
      approvals: [],
      interruptionNeedsAction: false,
      turnWorking: false,
      turnFailed: true,
    });
    const paused = buildExpeditionParty({
      stage: emptyStageState(),
      organicState: "blocked",
      organicStatus: "Paused",
      submittedMessage: "Still here",
      liveTrace: [],
      insights: [],
      approvals: [],
      interruptionNeedsAction: true,
      turnWorking: false,
      turnFailed: false,
    });

    expect(failed.phase).toBe("failed");
    expect(paused.phase).toBe("paused");
  });

  test("never invents specialists when the stage has none", () => {
    const party = buildExpeditionParty({
      stage: emptyStageState(),
      organicState: "working",
      organicStatus: "Responding",
      submittedMessage: "Hello",
      liveTrace: [{ kind: "jev.start", t: 0 }],
      insights: [],
      approvals: [],
      interruptionNeedsAction: false,
      turnWorking: true,
      turnFailed: false,
    });

    expect(party.members.every((m) => m.role === "organic")).toBe(true);
    expect(party.members).toHaveLength(1);
  });
});
