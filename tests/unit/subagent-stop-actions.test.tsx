import type { ArcadiaSubagent } from "@/lib/arcadia/multitask/types";

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, cleanup, fireEvent } from "@testing-library/react";

import { render } from "../helpers/render";

import { ActiveSubagentStrip, InlineSubagentActivity } from "@/components/chat/subagent-activity";

const stopped: ArcadiaSubagent = {
  id: "agent-coder",
  name: "Reed",
  role: "coder",
  blurb: "Implements the slice",
  goal: "Review keyboard navigation",
  progress: "I couldn't finish this.",
  progressPct: 0,
  status: "blocked",
  statusAt: 1,
  milestones: [],
  voiceId: "coral",
  threadId: "child",
  latestGoalId: "goal-1",
  stoppedBecause: "it reached the cost limit for one run",
  resumable: true,
};
const originalFetch = globalThis.fetch;
let requests: { url: string; body: unknown }[];
let reply: () => Response;
let refreshes: number;
const controls = {
  orchestratorThreadId: "parent",
  refreshBoard: () => {
    refreshes += 1;
  },
};

beforeEach(() => {
  requests = [];
  refreshes = 0;
  reply = () => Response.json({ ok: true });
  globalThis.fetch = (async (url, init) => {
    requests.push({ url: String(url), body: JSON.parse(String(init?.body)) });

    return reply();
  }) as typeof fetch;
});
afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
});

const row = (agent: ArcadiaSubagent) => (
  <InlineSubagentActivity id="row" agent={agent} stopControls={controls} />
);

describe("a stopped subagent's row", () => {
  test("says why it stopped and resumes once, until the board catches up", async () => {
    const app = render(row(stopped));

    expect(
      app.getByText("Stopped because it reached the cost limit for one run.").closest("details")
    ).toBeNull();
    const resume = () => app.getByRole("button", { name: "Resume Reed" }) as HTMLButtonElement;

    await act(async () => {
      fireEvent.click(resume());
    });
    fireEvent.click(resume());
    expect(requests).toEqual([
      { url: "/api/chat/parent/arcadia/subagents/child", body: { action: "resume", statusAt: 1 } },
    ]);
    expect(refreshes).toBe(1);
    expect(resume().disabled).toBe(true);

    app.rerender(row({ ...stopped, status: "working", statusAt: 2 }));
    expect(app.queryByRole("button", { name: /Resume|Dismiss/ })).toBeNull();
    // Stopped again: the buttons work again.
    app.rerender(row({ ...stopped, statusAt: 3 }));
    expect(resume().disabled).toBe(false);
  });

  test("a refused action can be tried again", async () => {
    reply = () => Response.json({ error: "Plan usage limit reached" }, { status: 429 });
    const app = render(row(stopped));

    await act(async () => {
      fireEvent.click(app.getByRole("button", { name: "Resume Reed" }));
    });
    expect((app.getByRole("button", { name: "Resume Reed" }) as HTMLButtonElement).disabled).toBe(
      false
    );
  });

  test("once dismissed, Resume waits inside the row", () => {
    const app = render(row({ ...stopped, status: "idle" }));

    expect(app.queryByRole("button", { name: "Dismiss Reed" })).toBeNull();
    expect(app.getByText("Resume").closest("details")).toBeTruthy();
  });

  test("an early report offers Resume; a finished one and an approval stop do not", () => {
    const app = render(row({ ...stopped, status: "done" }));

    expect(app.getByText(/^Wrapped up early because/)).toBeTruthy();
    expect(app.getByRole("button", { name: "Resume Reed" })).toBeTruthy();
    expect(app.queryByRole("button", { name: "Dismiss Reed" })).toBeNull();

    app.rerender(row({ ...stopped, status: "done", resumable: false, stoppedBecause: null }));
    expect(app.queryByRole("button", { name: "Resume Reed" })).toBeNull();

    app.rerender(row({ ...stopped, resumable: false }));
    expect(app.queryByRole("button", { name: "Resume Reed" })).toBeNull();
    expect(app.getByRole("button", { name: "Dismiss Reed" })).toBeTruthy();
  });
});

describe("the active subagents strip", () => {
  test("dismisses stopped work beside its button, and nothing else", async () => {
    const app = render(
      <ActiveSubagentStrip
        agents={[stopped, { ...stopped, id: "other", name: "Lyra", status: "working" }]}
        onReveal={() => {}}
        stopControls={controls}
      />
    );
    const dismiss = app.getByRole("button", { name: "Dismiss Reed" });

    expect(dismiss.closest("button")!.parentElement!.closest("button")).toBeNull();
    expect(app.queryByRole("button", { name: "Dismiss Lyra" })).toBeNull();
    await act(async () => {
      fireEvent.click(dismiss);
    });
    expect(requests).toEqual([
      { url: "/api/chat/parent/arcadia/subagents/child", body: { action: "dismiss", statusAt: 1 } },
    ]);
    expect(refreshes).toBe(1);
  });
});
