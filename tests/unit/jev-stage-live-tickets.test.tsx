import { afterEach, beforeEach, expect, jest, mock, test } from "bun:test";
import { act, cleanup, render, renderHook } from "@testing-library/react";

import { useErgonTicketTracking } from "@/components/jev-stage/use-ergon-ticket-tracking";
import { useLiveTickets } from "@/components/jev-stage/use-live-tickets";
import { emptyJevStageBundle, type JevStageTurnInsight } from "@/lib/jev-stage/schema";
import { bindTicketBoards, ticketSnapshots, windowTrace } from "@/lib/jev-stage/ticket-snapshots";
import { projectTickets, visibleTicketSources } from "@/lib/jev-stage/live-tickets";
import { stageTicket } from "@/lib/jev-stage/ergon-ticket";
import { windowInput } from "@/lib/jev-stage/ergon-tracking";

const originalFetch = globalThis.fetch;
const hidden = Object.getOwnPropertyDescriptor(document, "hidden");
const online = Object.getOwnPropertyDescriptor(navigator, "onLine");
function visibility(value: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, value });
  document.dispatchEvent(new Event("visibilitychange"));
}
function connection(value: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, value });
  window.dispatchEvent(new Event(value ? "online" : "offline"));
}
beforeEach(() => {
  jest.useFakeTimers();
  visibility(false);
  connection(true);
});
afterEach(() => {
  cleanup();
  window.getSelection()?.removeAllRanges();
  jest.useRealTimers();
  globalThis.fetch = originalFetch;
  if (hidden) Object.defineProperty(document, "hidden", hidden);
  else Reflect.deleteProperty(document, "hidden");
  if (online) Object.defineProperty(navigator, "onLine", online);
  else Reflect.deleteProperty(navigator, "onLine");
});
const query = { updatedWithinMinutes: 20, project: "Menus", state: "started" };
function ticket(id: string, age = 0, title = "Review menus") {
  return stageTicket(
    {
      id,
      title,
      status: "In Progress",
      statusType: "started",
      updatedAt: new Date(Date.now() - age).toISOString(),
    },
    "https://example.org"
  )!;
}
function fixture() {
  const bundle = emptyJevStageBundle();
  const original = ticket("DEMO-1", 20 * 60_000 - 5000);
  const recorded = windowTrace("ergon_list_issues", query, { issues: [original] })!;
  const insight = {
    turnId: "turn",
    trace: [
      {
        kind: "hop.tool",
        hopId: "respond",
        t: 1,
        tool: { name: "ergon_list_issues", ok: true, result: "1 issue", effect: null, ...recorded },
      },
    ],
  } as JevStageTurnInsight;
  bundle.stage.messages = [
    { role: "user", id: "turn", text: "What's new?" },
    { role: "assistant", id: "answer", text: "Only DEMO-1 changed." },
  ];
  bundle.stage.widgets = [
    {
      id: "board",
      kind: "block",
      title: "Menus",
      rect: { x: 0, y: 0, w: 10, h: 10 },
      block: {
        type: "ergon-board",
        version: 1,
        title: "Menus",
        columns: [{ id: "active", label: "In Progress" }],
        items: [
          {
            source: "ticket",
            id: original.id,
            stateType: "active",
            title: original.title,
            state: original.status,
            priority: "none",
          },
        ],
      },
    },
  ];
  bundle.insights = [bindTicketBoards(insight, bundle.stage.widgets)];
  return { bundle, original, sources: visibleTicketSources(bundle, "board,answer") };
}
function respond(fn: () => Response) {
  const fetch = mock(async (_path: unknown, _init?: RequestInit) => fn());
  globalThis.fetch = fetch as unknown as typeof globalThis.fetch;
  return fetch;
}
async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

test("one rolling query serves board and answer, admits new matches, and locally expires old ones", async () => {
  const { bundle, original, sources } = fixture();
  expect(windowInput(query)).toEqual({
    state: "started",
    project: "Menus",
    limit: 25,
    updatedAt: "-PT20M",
  });
  expect(sources.asOf.has("answer")).toBe(true);
  expect(sources.displayedIds).toEqual([]);
  const added = ticket("DEMO-2");
  const fetch = respond(() =>
    Response.json({ tickets: [added, original], windows: [[added.id, original.id]] })
  );
  const view = renderHook(() => {
    const { reading } = useErgonTicketTracking(sources);
    return useLiveTickets(bundle, sources, reading);
  });
  await advance(0);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({ ids: [], queries: [query] });
  expect(view.result.current.state.messages[1].text).toContain("DEMO-2, DEMO-1");
  await advance(5001);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(view.result.current.state.messages[1].text).not.toContain("DEMO-1");
  expect(view.result.current.state.widgets[0]).toMatchObject({
    block: { items: [{ id: "DEMO-2" }] },
  });
  expect(bundle.stage.messages[1].text).toBe("Only DEMO-1 changed.");
});

test("an edit to a matching ticket replaces the old claims without changing history", () => {
  const { bundle, sources, original } = fixture();
  const updated = ticket(original.id, 0, "Review desserts");
  const reading = {
    at: Date.now(),
    byId: new Map([[updated.id, updated]]),
    windows: new Map([[JSON.stringify(query), [updated.id]]]),
  };
  const projected = projectTickets(bundle, sources, Date.now(), reading);

  expect(projected.messages[1].text).toContain("Matching tickets");
  expect(projected.widgets[0]).toMatchObject({ block: { items: [{ title: updated.title }] } });
  expect(bundle.stage.messages[1].text).toBe("Only DEMO-1 changed.");
  expect(visibleTicketSources(bundle, "").snapshots).toEqual([]);
  expect(visibleTicketSources(bundle, "board").queries).toEqual([query]);
});

test("only the latest recorded reading controls the reply, never unsourced prose", () => {
  const { bundle } = fixture();
  const trace = bundle.insights[0].trace!;
  const event = trace[0];
  if (event.kind !== "hop.tool") throw new Error("Expected a tool call");
  trace.push({
    ...event,
    tool: { ...event.tool, ...windowTrace("ergon_list_issues", query, { issues: [] }) },
  });
  expect(ticketSnapshots(bundle.insights[0]).map((s) => s.issues)).toEqual([[]]);
  bundle.insights = [];
  expect(projectTickets(bundle, visibleTicketSources(bundle, "answer"), Date.now() + 3600000)).toBe(
    bundle.stage
  );
});

test("focused and selected replies wait for release before expiring with no network read", async () => {
  const { bundle, sources } = fixture();
  function Reply() {
    const { state, ticketRoot } = useLiveTickets(bundle, sources);
    return (
      <div ref={ticketRoot}>
        <div className="stage-response">
          <button type="button">{state.messages[1].text}</button>
        </div>
      </div>
    );
  }
  const view = render(<Reply />);
  const button = view.getByRole("button");
  button.focus();
  await advance(5001);
  expect(button.textContent).toBe("Only DEMO-1 changed.");
  button.blur();
  const range = document.createRange();
  range.selectNodeContents(button);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(range);
  expect(window.getSelection()?.toString()).toBe("Only DEMO-1 changed.");
  await advance(1);
  expect(button.textContent).toBe("Only DEMO-1 changed.");
  window.getSelection()?.removeAllRanges();
  act(() => {
    document.dispatchEvent(new Event("selectionchange"));
  });
  await advance(20);
  expect(button.textContent).toContain("none");
});

test("duplicate views share a poll, refresh on return, back off on errors and stop on removal", async () => {
  let fail = false;
  let title = "Review menus";
  const fetch = respond(() =>
    fail
      ? Response.json({ error: "Slow down" }, { status: 429 })
      : Response.json({ tickets: [ticket("DEMO-1", 0, title)] })
  );
  const view = renderHook((ids: string[]) => useErgonTicketTracking({ displayedIds: ids }), {
    initialProps: ["DEMO-1", "demo-1"],
  });
  await advance(0);
  expect(JSON.parse(String(fetch.mock.calls[0][1]?.body)).ids).toEqual(["DEMO-1"]);
  expect(fetch).toHaveBeenCalledTimes(1);
  title = "Review recipes";
  await advance(60000);
  expect(view.result.current.reading?.byId.get("DEMO-1")?.title).toBe(title);
  act(() => visibility(true));
  await advance(180000);
  expect(fetch).toHaveBeenCalledTimes(2);
  await act(async () => visibility(false));
  expect(fetch).toHaveBeenCalledTimes(3);
  act(() => connection(false));
  await advance(180000);
  expect(fetch).toHaveBeenCalledTimes(3);
  fail = true;
  await act(async () => connection(true));
  expect(view.result.current.failedSince).toBeDefined();
  await advance(119999);
  expect(fetch).toHaveBeenCalledTimes(4);
  fail = false;
  await advance(1);
  expect(view.result.current.failedSince).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(5);
  view.rerender([]);
  await advance(120000);
  expect(fetch).toHaveBeenCalledTimes(5);
  view.rerender(["DEMO-1"]);
  await advance(0);
  view.unmount();
  await advance(120000);
  expect(fetch).toHaveBeenCalledTimes(6);
});
