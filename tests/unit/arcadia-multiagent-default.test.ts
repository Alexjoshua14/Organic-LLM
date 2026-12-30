import { describe, expect, test } from "bun:test";

import {
  decodeSettingsCookie,
  encodeSettingsCookie,
  resolveArcadiaMultiagentDefault,
} from "@/lib/core-input/settings-cookie";
import {
  ARCADIA_ORCHESTRATOR_SPEAK_ID,
  isOrchestratorSpeakId,
  orchestratorToSpeakSeed,
} from "@/lib/arcadia/multitask/orchestrator-speak";
import { formatSubagentSessionContext } from "@/lib/arcadia/multitask/format-seed";

describe("Arcadia Multiagent default on the server", () => {
  const flags = {
    experimentalContextEffort: false,
    experimentalArcadiaMarkdownPreview: false,
    experimentalThreadTuning: false,
    entries: [] as Array<[number, number]>,
  };

  test("no cookie means the schema default: on", () => {
    expect(resolveArcadiaMultiagentDefault(null)).toBe(true);
  });

  test("a cookie written before the bit existed still reads as on", () => {
    expect(resolveArcadiaMultiagentDefault(decodeSettingsCookie("1_7"))).toBe(true);
  });

  test("turning the default off round-trips through the cookie", () => {
    const off = decodeSettingsCookie(
      encodeSettingsCookie({ ...flags, arcadiaMultiagentDefaultOff: true })
    );
    const on = decodeSettingsCookie(
      encodeSettingsCookie({ ...flags, arcadiaMultiagentDefaultOff: false })
    );

    expect(resolveArcadiaMultiagentDefault(off)).toBe(false);
    expect(resolveArcadiaMultiagentDefault(on)).toBe(true);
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
