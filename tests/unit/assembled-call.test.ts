import { describe, expect, test } from "bun:test";

import { accessLabel, parseAssembledCall } from "@/lib/llm/subagents/orchestrator/assembled-call";

const call = {
  brief: "SECRET BRIEF BODY",
  model: { id: "google/gemini-4-neon", name: "Gemini 4 Neon", named: true },
  effort: "low",
  tools: {
    allowlist: [],
    effective: ["read_context_item"],
    withheld: ["research_search"],
    callable: true,
  },
  memories: [
    { ref: "memory:m-42", added: "auto", chars: 80, text: "PRIVATE MEMORY TEXT" },
    { ref: "rabbithole:sess/n1" },
  ],
  cost: { estimatedInputTokens: 1200, estimatedColdCostUsd: 0.02, ceilingUsd: 0.25 },
  reservation: {
    status: "reserved",
    ceilingUsd: 0.25,
    reservationId: "hold-secret",
    reservedUsd: 0.25,
  },
  omissions: ["Memory is off for this turn, so no memories were retrieved."],
  context: "FULL ASSIGNMENT CONTEXT",
};

describe("assembled call view", () => {
  test("keeps labels and refs, never bodies or extra context fields", () => {
    const view = parseAssembledCall({ success: true, call });

    expect(view).toMatchObject({
      modelId: "google/gemini-4-neon",
      modelName: "Gemini 4 Neon",
      named: true,
      effort: "low",
      toolCount: 1,
      withheldCount: 1,
      memoryCount: 2,
      memoryRefs: ["memory:m-42", "rabbithole:sess/n1"],
      reservationStatus: "reserved",
      reservationId: "hold-secret",
    });
    expect(JSON.stringify(view)).not.toContain("SECRET");
    expect(JSON.stringify(view)).not.toContain("PRIVATE");
    expect(JSON.stringify(view)).not.toContain("FULL ASSIGNMENT");
  });

  test("says whether the run could make changes, and nothing for calls saved without it", () => {
    const label = (tools: Record<string, unknown>) =>
      accessLabel(parseAssembledCall({ call: { ...call, tools: { ...call.tools, ...tools } } })!);

    expect(label({ access: "read" })).toBe("read-only");
    expect(label({ access: "write" })).toBe("can make changes");
    expect(label({ access: "write", callable: false })).toBeNull();
    expect(label({})).toBeNull();
  });

  test("drops a payload that isn't an assembled call", () => {
    expect(parseAssembledCall({ success: true, agentId: "agent-planner" })).toBeNull();
    expect(parseAssembledCall(null)).toBeNull();
  });
});
