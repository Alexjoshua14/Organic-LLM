import { afterEach, expect, jest, test } from "bun:test";
import { act, cleanup, fireEvent, within } from "@testing-library/react";

import {
  demoActivity,
  demoLast,
  describeActivity,
} from "@/app/sandbox/subagents/cards/_components/next-agent-activity";
import { SubagentCardLab } from "@/app/sandbox/subagents/cards/_components/subagent-card-lab";
import { AgentRow } from "@/components/agents/agent-row";
import { useFlipboardNumber } from "@/components/molecules/flipboard/flipboard";
import { models } from "@/lib/schemas/chat";

import { render } from "../helpers/render";

afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

test("Flipboard increments from the visible total, cancels interrupted batches and resets", () => {
  const original = globalThis.requestAnimationFrame;
  const cancel = globalThis.cancelAnimationFrame;
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  globalThis.requestAnimationFrame = (callback) => {
    frames.set(++id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = (key) => {
    frames.delete(key);
  };
  function Counter({ target, duration = 400 }: { target: number; duration?: number }) {
    return <output>{useFlipboardNumber(target, duration, "increment")}</output>;
  }
  function tick(elapsed: number) {
    const callbacks = [...frames.values()];
    frames.clear();
    act(() => callbacks.forEach((callback) => callback(performance.now() + elapsed)));
  }
  try {
    const view = render(<Counter target={8} />);
    const value = () => view.container.textContent;
    view.rerender(<Counter target={10} />);
    expect(value()).toBe("8");
    tick(230);
    expect(value()).toBe("9");
    view.rerender(<Counter target={12} />);
    expect(frames.size).toBe(1);
    tick(160);
    expect(value()).toBe("10");
    tick(410);
    expect(value()).toBe("12");
    view.rerender(<Counter target={18} />);
    view.rerender(<Counter target={0} />);
    tick(500);
    expect(value()).toBe("0");
    view.rerender(<Counter target={10} duration={0} />);
    expect(value()).toBe("10");
    expect(frames.size).toBe(0);
  } finally {
    globalThis.requestAnimationFrame = original;
    globalThis.cancelAnimationFrame = cancel;
  }
});

test("activity deduplicates calls and sources without treating a result as completion", () => {
  const sample = demoActivity(2);
  const call = sample.calls[0];
  const calls = [
    call,
    call,
    { ...call, id: "duplicate-url" },
    { ...demoActivity(5).calls[1], failed: true },
  ];
  expect(describeActivity({ ...sample, calls })).toMatchObject({
    count: 1,
    state: "working",
    reaching: false,
  });
  expect(describeActivity({ ...sample, status: "blocked" }).state).toBe("blocked");
  expect(describeActivity({ ...sample, status: "done" }).state).toBe("complete");
  expect(describeActivity({ ...sample, goalId: "new", calls: [] }).count).toBe(0);
});

test("successful searches aggregate independently of chronology; source matches use URLs, not titles", () => {
  const sample = demoActivity(2);
  const call = sample.calls[0];
  const calls = [
    call,
    call,
    { ...call, id: "same-url" },
    { ...call, id: "another", sources: [{ title: "Transit map", url: "https://example.org/b" }] },
    { ...call, id: "pending", pending: true },
    { ...call, id: "next" },
    { ...call, id: "failed", failed: true },
    { ...call, id: "retry" },
    { ...call, id: "read", tool: "research_read", sources: [] },
    { ...call, id: "" },
    { ...call, id: "" },
  ];
  const { trace, count, searches, searchSources } = describeActivity({ ...sample, calls });
  expect([count, searches, searchSources]).toEqual([2, 7, 2]);
  expect(trace.map(({ call }) => call)).toEqual(calls.slice(1));
  expect(new Set(trace.map(({ key }) => key)).size).toBe(trace.length);
  expect(trace.filter(({ search }) => !search).map(({ call }) => call.id)).toEqual([
    "pending",
    "failed",
    "read",
  ]);
});

test("living agent keeps one mark while results accumulate and replay clears the trace", () => {
  const lab = within(
    render(<SubagentCardLab />).getByRole("region", { name: "Next living agent" })
  );
  const mark = lab.getByLabelText("Lyra identity mark");
  const step = lab.getByRole("button", { name: "Step" });

  expect(lab.queryByRole("button", { name: /trace for Lyra/i })).toBeNull();
  fireEvent.click(step);
  const disclosure = lab.getByRole("button", { name: "Trace for Lyra", expanded: false });
  fireEvent.click(disclosure);
  for (const [index, state] of ["working", "working", "idle", "working", "working"].entries()) {
    if (index > 0) fireEvent.click(step);
    expect(lab.getByLabelText("Lyra identity mark")).toBe(mark);
    expect(mark.getAttribute("data-activity-state")).toBe(state);
  }
  expect(disclosure.querySelector(".tabular-nums")?.textContent).toBe("2");
  expect(lab.queryByRole("list", { name: "Tool calls" })).toBeNull();
  const group = lab.getByRole("button", { name: /2 searches · 2 sources/, expanded: false });
  fireEvent.click(group);
  expect(group.getAttribute("aria-expanded")).toBe("true");
  expect(lab.getByRole("list", { name: "Tool calls" }).textContent).toMatch(
    /Transit map.*Station guide/
  );
  expect(lab.getByRole("button", { name: "Result for Station guide" })).toBeTruthy();
  expect(
    lab.getByRole("button", { name: /2 sources.*Activity trace for Lyra/, expanded: true })
  ).toBe(disclosure);
  fireEvent.click(disclosure);
  expect(disclosure.getAttribute("aria-expanded")).toBe("false");
  expect(lab.queryByRole("list")).toBeNull();
  fireEvent.click(disclosure);
  fireEvent.click(lab.getByRole("button", { name: "Replay" }));
  expect(lab.queryByRole("list", { name: "Tool calls" })).toBeNull();
  expect(lab.queryByRole("region", { name: "Lyra activity trace" })).toBeNull();
});

test("an agent without recorded calls shows its status and no empty trace", () => {
  const row = render(
    <AgentRow compact activity={{ ...demoActivity(0), name: "Mira", status: "done", calls: [] }} />
  );
  expect(row.getByText("Reported")).toBeTruthy();
  expect(row.queryByRole("button")).toBeNull();
});

test("connected agents show git and ticket results in their own form", () => {
  const lab = within(
    render(<SubagentCardLab />).getByRole("region", { name: "Next connected agents" })
  );

  expect(lab.getByText("Reading")).toBeTruthy();
  fireEvent.click(lab.getByRole("button", { name: "Trace for Reed" }));
  expect(lab.getByText("git log · transit-map")).toBeTruthy();
  expect(lab.getByText("main · 4f2a91c")).toBeTruthy();
  expect(lab.getByText("Pending")).toBeTruthy();
  fireEvent.click(lab.getByRole("button", { name: "Trace for Mira" }));
  expect(lab.getByText("MAP-12").textContent).toBe("MAP-12 · Show step-free routes");
  expect(lab.getByText("Failed")).toBeTruthy();
  expect(lab.queryByText(/sources?$/)).toBeNull();
});

test("a finished run marks unanswered calls and counts the ones it dropped", () => {
  const row = render(
    <AgentRow
      compact
      activity={{
        ...demoActivity(0),
        status: "done",
        earlierCalls: 3,
        calls: [
          {
            id: "a",
            tool: "ergon_save_issue",
            label: "Updating MAP-1",
            unfinished: true,
            sources: [],
          },
        ],
      }}
    />
  );
  fireEvent.click(row.getByRole("button", { name: "Trace for Lyra" }));
  expect(row.getByText("Unfinished")).toBeTruthy();
  expect(row.queryByText("Pending")).toBeNull();
  expect(row.getByText("3 earlier calls not kept")).toBeTruthy();
});

test("replay keeps exactly one animated verb on each search and clears it on receipt", () => {
  jest.useFakeTimers();
  const lab = render(<SubagentCardLab />).getByRole("region", { name: "Next living agent" });
  fireEvent.click(within(lab).getByRole("button", { name: "Replay" }));
  for (let step = 1; step <= demoLast + 1; step++) {
    expect(within(lab).getByText(`${step}/${demoLast + 1}`)).toBeTruthy();
    const labels = lab.querySelectorAll("article [aria-live] .processing-text-burn");
    const searching = [2, 5, 8, 11, 15, 18, 21, 24].includes(step);
    const working = [7, 10, 12, 14, 17, 20, 23, 26].includes(step);
    expect(labels).toHaveLength(searching || working ? 1 : 0);
    if (labels.length) {
      expect(
        labels[0].querySelectorAll(
          ".processing-text-burn__layer:not(.processing-text-burn__layer--outgoing)"
        )
      ).toHaveLength(1);
      expect(
        labels[0].querySelector(
          ".processing-text-burn__layer:not(.processing-text-burn__layer--outgoing)"
        )?.textContent
      ).toBe(searching ? "Searching" : "Working");
    }
    act(() => jest.advanceTimersByTime(1100));
  }
});

test("lab controls keep both versions and device previews in the same agent state", () => {
  // Four FluidGlass Speak bars remount under Call active; give the Pi suite room.
  jest.setTimeout(15_000);
  const app = render(<SubagentCardLab />);

  fireEvent.click(app.getByRole("radio", { name: "Blocked" }));

  for (const version of ["Current", "Next"]) {
    for (const device of ["desktop", "mobile"]) {
      // Mobile samples are `hidden sm:block` so phones keep a single readable card in 100vh.
      const sample = app.getByRole("region", {
        name: `${version} ${device} card`,
        hidden: device === "mobile",
      });

      expect(sample.querySelector('[data-activity-state="blocked"]')).not.toBeNull();
      expect(within(sample).getByText("Lyra")).toBeTruthy();
      expect(within(sample).getByText(models.anthropic.sonnet.name)).toBeTruthy();
    }
  }

  fireEvent.click(app.getByRole("switch", { name: "Call active" }));

  for (const version of ["Current", "Next"]) {
    const desktop = within(app.getByRole("region", { name: `${version} desktop card` }));

    expect(desktop.getByRole("button", { name: "End voice session" })).toBeTruthy();
    expect(desktop.getByText("Live voice with Lyra")).toBeTruthy();
  }

  fireEvent.click(app.getByRole("switch", { name: "Call active" }));
  expect(app.queryByRole("button", { name: "End voice session" })).toBeNull();
  expect(app.getAllByRole("button", { name: "Speak to Lyra", hidden: true })).toHaveLength(4);
});

test("state selector supports arrow-key selection and wraps focus", () => {
  const app = render(<SubagentCardLab />);
  const idle = app.getByRole("radio", { name: "Idle" });
  const working = app.getByRole("radio", { name: "Working" });
  const done = app.getByRole("radio", { name: "Done" });

  expect(working.getAttribute("tabindex")).toBe("0");
  fireEvent.keyDown(working, { key: "ArrowLeft" });
  expect(idle.getAttribute("aria-checked")).toBe("true");
  expect(document.activeElement).toBe(idle);
  fireEvent.keyDown(idle, { key: "ArrowLeft" });
  expect(done.getAttribute("aria-checked")).toBe("true");
  expect(document.activeElement).toBe(done);
  fireEvent.keyDown(done, { key: "ArrowRight" });
  expect(idle.getAttribute("aria-checked")).toBe("true");
  expect(document.activeElement).toBe(idle);
});

test("auto cycle advances all four states and stops when disabled", () => {
  jest.useFakeTimers();
  const app = render(<SubagentCardLab />);
  const toggle = app.getByRole("switch", { name: "Auto cycle" });

  expect((toggle as HTMLInputElement).checked).toBe(false);
  fireEvent.click(toggle);

  for (const name of ["Blocked", "Done", "Idle", "Working"]) {
    act(() => jest.advanceTimersByTime(2_000));
    expect(app.getByRole("radio", { name }).getAttribute("aria-checked")).toBe("true");
  }

  fireEvent.click(toggle);
  act(() => jest.advanceTimersByTime(6_000));
  expect(app.getByRole("radio", { name: "Working" }).getAttribute("aria-checked")).toBe("true");
});

test("the next card opens its thread without routing Speak clicks through the card", () => {
  const app = render(<SubagentCardLab />);
  const next = within(app.getByRole("region", { name: "Next desktop card" }));
  const thread = next.getByRole("link", { name: "Open Lyra's thread" });
  const speak = next.getByRole("button", { name: "Speak to Lyra" });
  const selected = app.getByRole("switch", { name: "Selected" }) as HTMLInputElement;

  expect(next.queryByText("Open thread")).toBeNull();
  expect(thread.getAttribute("href")).toBe("/sandbox/arcadia/card-lab-preview");
  expect(thread.contains(speak)).toBe(false);
  fireEvent.click(speak);
  expect(selected.checked).toBe(false);
  expect((app.getByRole("switch", { name: "Call active" }) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(thread);
  expect(selected.checked).toBe(true);
});
