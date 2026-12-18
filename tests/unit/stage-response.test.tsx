import type { StageState } from "@/lib/stage/schema";

import { afterEach, expect, test } from "bun:test";
import { cleanup, render, within } from "@testing-library/react";
import { RippleTextScope, useRippleTextGate } from "@/components/design-system/ripple-text";
import { StageResponse, type StageLiveReply } from "@/components/stage/stage-response";
import { emptyStageState } from "@/lib/stage/schema";

const matchMedia = window.matchMedia;

afterEach(() => {
  cleanup();
  window.matchMedia = matchMedia;
});
test("the reading surface shows the selected author's own words, and Organic's by default", () => {
  const planner = { id: crypto.randomUUID(), name: "Planner", kind: "subagent" as const };
  const state = emptyStageState();
  state.messages = [
    { id: crypto.randomUUID(), role: "assistant", text: "Organic is coordinating." },
    { id: crypto.randomUUID(), role: "assistant", text: "My independent result.", author: planner },
  ];
  const view = render(<StageResponse state={state} />);
  expect(view.getByRole("region", { name: "Organic’s response" }).textContent).toContain(
    "coordinating"
  );
  expect(view.queryByText("My independent result.")).toBeNull();
  // No author tabs or piece navigation: the surface is only the words. Scoped to this render,
  // since the default queries cover the whole document and another file's leftovers.
  expect(within(view.container).queryAllByRole("button")).toHaveLength(0);

  view.rerender(<StageResponse state={state} selectedAuthor={planner.id} />);
  expect(view.getByRole("region", { name: "Planner’s response" }).textContent).toContain(
    "independent result"
  );
  expect(view.queryByText("Organic is coordinating.")).toBeNull();

  // An author with nothing said or placed falls back to Organic rather than an empty surface.
  view.rerender(<StageResponse state={state} selectedAuthor={crypto.randomUUID()} />);
  expect(view.getByRole("region", { name: "Organic’s response" })).toBeTruthy();
});

test("a working specialist that hasn't spoken shows what it is doing; expanding is opt-in", () => {
  const id = crypto.randomUUID();
  const state = emptyStageState();
  state.subagents = [
    {
      id,
      name: "Researcher",
      goal: "Compare three approaches",
      status: "working",
      startedAt: new Date().toISOString(),
      result: null,
      slot: 0,
      memory: false,
      webSearch: false,
    },
  ];
  const view = render(
    <StageResponse state={state} selectedAuthor={id} onToggleExpanded={() => undefined} />
  );
  expect(view.getByRole("region", { name: "Researcher’s response" }).textContent).toContain(
    "Working on: Compare three approaches"
  );
  expect(view.getByRole("button", { name: "Give response more room" })).toBeTruthy();
});

function LiveStage({ state, live }: { state: StageState; live: StageLiveReply | null }) {
  const gate = useRippleTextGate(true);

  return (
    <RippleTextScope gate={gate}>
      <StageResponse ripple live={live} state={state} />
    </RippleTextScope>
  );
}

test("a streamed reply enters once, then its saved reply takes over in place", () => {
  window.matchMedia = ((query: string) =>
    ({ media: query, matches: false }) as unknown as MediaQueryList) as typeof matchMedia;
  const turnId = crypto.randomUUID();
  const earlier = emptyStageState();

  earlier.messages = [
    { id: crypto.randomUUID(), role: "user", text: "What's the premise of Palworld?" },
    { id: crypto.randomUUID(), role: "assistant", text: "Creatures and survival." },
  ];
  const saved: StageState = {
    ...earlier,
    messages: [
      ...earlier.messages,
      { id: turnId, role: "user", text: "Tell me more" },
      { id: crypto.randomUUID(), role: "assistant", text: "Pals farm, fight and build." },
    ],
  };
  const view = render(<LiveStage live={null} state={earlier} />);
  const reply = () => within(view.container).getByRole("region", { name: "Organic’s response" });
  const entrances = () => view.container.querySelectorAll("[data-ripple-entrance]");

  // The stream opens with nothing to show yet, so the last saved reply stays.
  view.rerender(<LiveStage live={{ turnId, text: "" }} state={earlier} />);
  expect(reply().textContent).toContain("Creatures and survival.");
  expect(entrances()).toHaveLength(0);

  view.rerender(<LiveStage live={{ turnId, text: "Pals farm" }} state={earlier} />);
  const streaming = reply();

  expect(streaming.textContent).toContain("Pals farm");
  expect(entrances()).toHaveLength(1);
  const entrance = entrances()[0];

  view.rerender(<LiveStage live={{ turnId, text: "Pals farm, fight" }} state={saved} />);
  // The saved reply wins while the stream winds down, then the stream clears.
  expect(reply()).toBe(streaming);
  expect(streaming.textContent).toContain("Pals farm, fight and build.");
  view.rerender(<LiveStage live={null} state={saved} />);
  expect(reply()).toBe(streaming);
  expect([...entrances()]).toEqual([entrance!]);

  // Another author's view never shows Organic's stream.
  const other = render(
    <StageResponse live={{ turnId, text: "Pals farm" }} selectedAuthor="planner" state={earlier} />
  );

  expect(other.container.textContent).toContain("Creatures and survival.");
});
