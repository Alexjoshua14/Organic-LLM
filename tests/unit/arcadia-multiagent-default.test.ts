import { describe, expect, test } from "bun:test";

import { shouldApplyArcadiaMultiagentDefault } from "@/lib/arcadia/multitask/default-view";
import {
  ARCADIA_ORCHESTRATOR_SPEAK_ID,
  isOrchestratorSpeakId,
  orchestratorToSpeakSeed,
} from "@/lib/arcadia/multitask/orchestrator-speak";
import { formatSubagentSessionContext } from "@/lib/arcadia/multitask/format-seed";

describe("shouldApplyArcadiaMultiagentDefault", () => {
  test("does nothing when the server already has Multiagent on", () => {
    expect(
      shouldApplyArcadiaMultiagentDefault({
        threadId: "thread-a",
        serverEnabled: true,
        preference: true,
        localEnabled: null,
      })
    ).toBe(false);
  });

  test("applies when preference is on and the thread was never toggled locally", () => {
    expect(
      shouldApplyArcadiaMultiagentDefault({
        threadId: "thread-a",
        serverEnabled: false,
        preference: true,
        localEnabled: null,
      })
    ).toBe(true);
  });

  test("respects an explicit local Exit (opt-out)", () => {
    expect(
      shouldApplyArcadiaMultiagentDefault({
        threadId: "thread-a",
        serverEnabled: false,
        preference: true,
        localEnabled: false,
      })
    ).toBe(false);
  });

  test("stays off when the Quick Settings preference is off", () => {
    expect(
      shouldApplyArcadiaMultiagentDefault({
        threadId: "thread-a",
        serverEnabled: false,
        preference: false,
        localEnabled: null,
      })
    ).toBe(false);
  });
});

describe("orchestrator speak seed", () => {
  test("uses the reserved id and orchestrator framing", () => {
    const seed = orchestratorToSpeakSeed({
      threadId: "thread-orc",
      agents: [
        { name: "Lyra", role: "researcher", status: "working" },
        { name: "Reed", role: "coder", status: "idle" },
      ],
    });

    expect(seed.agentId).toBe(ARCADIA_ORCHESTRATOR_SPEAK_ID);
    expect(isOrchestratorSpeakId(seed.agentId)).toBe(true);
    expect(seed.role).toBe("orchestrator");
    expect(seed.progress).toContain("Lyra");
    expect(seed.progress).toContain("1 specialist working");

    const ctx = formatSubagentSessionContext(seed);

    expect(ctx).toContain("Arcadia orchestrator");
    expect(ctx).not.toContain("Arcadia subagent");
  });
});
