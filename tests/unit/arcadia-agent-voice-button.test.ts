import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

import {
  AgentVoiceButton,
  agentVoiceToggleAction,
  resolveAgentVoiceState,
} from "@/app/sandbox/arcadia/_components/agent-voice-button";

describe("resolveAgentVoiceState", () => {
  const base = {
    agentId: "lyra",
    liveAgentId: "lyra" as string | null,
    voiceConnecting: false,
    voiceConnected: false,
    voicePaused: false,
    voiceError: null as string | null,
    voicePhase: "idle",
  };

  test("other agents stay idle while one line is live", () => {
    expect(
      resolveAgentVoiceState({
        ...base,
        agentId: "mira",
        liveAgentId: "lyra",
        voiceConnected: true,
        voicePhase: "speaking",
      })
    ).toBe("idle");
  });

  test("maps connecting, live, speaking, paused, and error on the owner", () => {
    expect(resolveAgentVoiceState({ ...base, voiceConnecting: true })).toBe("connecting");
    expect(
      resolveAgentVoiceState({ ...base, voiceConnected: true, voicePhase: "listening" })
    ).toBe("live");
    expect(
      resolveAgentVoiceState({ ...base, voiceConnected: true, voicePhase: "speaking" })
    ).toBe("speaking");
    expect(
      resolveAgentVoiceState({
        ...base,
        voicePaused: true,
        voiceError: "resume failed",
      })
    ).toBe("paused");
    expect(
      resolveAgentVoiceState({
        ...base,
        voiceError: "connect failed",
      })
    ).toBe("error");
  });
});

describe("agentVoiceToggleAction", () => {
  test("starts or retries from idle and error, resumes from pause, ends a live line", () => {
    expect(agentVoiceToggleAction("idle")).toBe("start");
    expect(agentVoiceToggleAction("error")).toBe("start");
    expect(agentVoiceToggleAction("paused")).toBe("resume");
    expect(agentVoiceToggleAction("connecting")).toBe("end");
    expect(agentVoiceToggleAction("live")).toBe("end");
    expect(agentVoiceToggleAction("speaking")).toBe("end");
  });
});

test("a specialist's colour inks its dots, never the tile behind them", () => {
  const html = renderToString(
    createElement(AgentVoiceButton, {
      agentId: "agent-researcher",
      name: "Lyra",
      seed: "lyra",
      status: "idle",
      voice: "idle",
      onClick: () => {},
    })
  );
  const grid = html.match(/<svg[^>]*organic-agent-dot-grid[^>]*>/)?.[0] ?? "";

  expect(grid).toContain("text-chart-2");
  expect(html).not.toContain("bg-chart-");
});
