import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render } from "@testing-library/react";

import { installBrowserMedia } from "../helpers/browser-media";
import { waitUntil } from "../helpers/wait";

import { JEV_STAGE_CHANGED_EVENT } from "@/lib/jev-stage/approval-schema";
import { emptyJevStageBundle } from "@/lib/jev-stage/schema";
import { assignStageSubagents, settleStageSubagent } from "@/lib/stage/subagent-state";

mock.module("@/components/chat/core-input", () => ({ CoreInput: () => <textarea /> }));
mock.module("@/components/voice/voice-session-provider", () => ({
  useVoiceSessionOptional: () => null,
}));
mock.module("@/hooks/use-voice-screen-context", () => ({ useVoiceScreenContext: () => {} }));
mock.module("@/components/stage/stage-pieces", () => ({ StagePieces: () => null }));
mock.module("@/components/continuity/context-picker", () => ({ ContextPicker: () => null }));
mock.module("@/components/chat/chat-message-markdown", () => ({
  ChatMessageMarkdown: ({ content }: { content: string }) => <p>{content}</p>,
}));

const { JevStageLab } = await import(
  "@/app/sandbox/prototypes/jev-stage/_components/jev-stage-lab"
);
const originalFetch = globalThis.fetch;
const restoreMedia = installBrowserMedia();

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
  restoreMedia();
});

test("approvals, specialists and design jobs leave Stage visible and Insight minimized", async () => {
  const bundle = emptyJevStageBundle();
  const approval = {
    id: "decision",
    title: "Approve task",
    detail: "{}",
    reason: "Review this change",
    estimatedUsd: null,
  };
  let approvals = [approval];

  globalThis.fetch = (async () => Response.json({ ...bundle, approvals })) as typeof fetch;
  const view = render(<JevStageLab />);
  const board = view.getByRole("region", { name: "Your 32 by 32 stage" });

  fireEvent.click(view.getByRole("button", { name: "Minimize Insight" }));
  function expectNoPanel() {
    expect(view.getByRole("region", { name: "Your 32 by 32 stage" })).toBe(board);
    expect(board.hasAttribute("inert")).toBe(false);
    expect(board.classList.contains("hidden")).toBe(false);
    expect(view.queryByRole("dialog")).toBeNull();
    expect(view.queryByRole("link", { name: /strata/i })).toBeNull();
    expect(view.queryByRole("button", { name: /strata/i })).toBeNull();
    expect(view.queryByRole("complementary")).toBeNull();
    expect(view.getByRole("button", { name: "Show Insight" }).getAttribute("aria-expanded")).toBe(
      "false"
    );
    expect(view.getByRole("button", { name: "Stage tools" }).getAttribute("aria-expanded")).toBe(
      "false"
    );
  }

  await waitUntil(() => !!view.queryByRole("button", { name: "Approve" }));
  expectNoPanel();

  approvals = [];
  bundle.stage = assignStageSubagents(bundle.stage, [{ name: "Scout", goal: "Compare menus" }]);
  fireEvent(window, new Event(JEV_STAGE_CHANGED_EVENT));
  await waitUntil(() => !!view.queryByText("Scout · queued"));
  expectNoPanel();

  bundle.stage.subagents![0].status = "working";
  fireEvent(window, new Event(JEV_STAGE_CHANGED_EVENT));
  await waitUntil(() => !!view.queryByRole("group", { name: "Scout: Working" }));
  expect(view.queryByRole("button", { name: "Approve" })).toBeNull();
  expectNoPanel();

  // Stacked pieces hide the grid marks on phones. Keep the name and status by the composer.
  bundle.stage.widgets = [
    {
      id: crypto.randomUUID(),
      kind: "note",
      title: "Dinner",
      text: "Menu",
      rect: { x: 8, y: 4, w: 12, h: 10 },
    },
  ];
  bundle.stage.viewCommand = { id: crypto.randomUUID(), target: { kind: "overview", id: null } };
  fireEvent(window, new Event(JEV_STAGE_CHANGED_EVENT));
  await waitUntil(() => !!view.queryByText("Scout · working"));
  expectNoPanel();

  bundle.stage = settleStageSubagent(bundle.stage, bundle.stage.subagents![0].id, "failed", null)!;
  fireEvent(window, new Event(JEV_STAGE_CHANGED_EVENT));
  await waitUntil(() => !!view.queryByText("Scout couldn’t finish this goal."));
  expectNoPanel();

  bundle.stage = {
    ...emptyJevStageBundle().stage,
    design: {
      id: crypto.randomUUID(),
      status: "failed",
      startedAt: new Date().toISOString(),
      brief: "Draft a plan",
    },
  };
  fireEvent(window, new Event(JEV_STAGE_CHANGED_EVENT));
  await waitUntil(() => !!view.queryByRole("button", { name: "Try designer again" }));
  expectNoPanel();
});
