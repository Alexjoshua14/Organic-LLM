// Run in an isolated Bun process from tests/integration/memory-lens.test.ts.
// Real lens, cards, feedback controls, sort menu, and pagination; only server boundaries are mocked.
import { afterEach, beforeEach, describe, expect, jest, mock, test } from "bun:test";
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import type { MemoryItem } from "mem0ai/oss";
import type { MemoryFeedbackRow, RecordMemoryFeedbackInput } from "@/lib/schemas/memory-quality";
import type { SearchResultType } from "@/lib/schemas/memory";
import type { Result } from "@/types";
import type { MemoryChange, MemoryRecord } from "@/lib/memory/lifecycle/state";
import { transitionMemory } from "@/lib/memory/lifecycle/state";

import { render } from "../helpers/render";
import { waitForElement } from "../helpers/wait";

type SearchResponse = Result<SearchResultType, string>;
const initial: MemoryItem[] = [
  { id: "older", memory: "Green tea preference", score: 0.95, createdAt: "2026-09-01T00:00:00Z" },
  { id: "newer", memory: "Coffee preference", score: 0.3, createdAt: "2026-09-24T00:00:00Z" },
];
const response = (results: MemoryItem[]): SearchResponse => ({
  data: { results, relations: [] },
  error: null,
});
const savedAt = "2026-09-25T00:00:00Z";
function asRecord(row: MemoryItem): MemoryRecord {
  return {
    id: row.id,
    revision: 0,
    text: row.memory,
    source: { kind: "legacy", speaker: "unknown" },
    createdAt: row.createdAt,
    updatedAt: row.createdAt ?? savedAt,
    status: "active",
    history: [],
  };
}

let rows: MemoryRecord[];
let enabled: boolean;
let generation: number;
const list = mock(async (view: string) =>
  Response.json({
    enabled,
    generation,
    items: rows.filter((row) => (row.status === "active") === (view === "active")),
  })
);
const patch = mock(async (change: { enabled: boolean; generation: number }) => {
  enabled = change.enabled;

  return Response.json({ enabled, generation: ++generation });
});
const overview = mock(async () => Response.json({ overview: "Current page" }));
const review = mock(async (_since: string | null) =>
  Response.json({
    generation,
    sequence: 5,
    groupsConsidered: 1,
    omittedGroups: 0,
    proposals: [],
  })
);

type Edit = { id: string; revision: number; generation: number } & (
  | MemoryChange
  | { action: "retryErase" }
);
const edit = mock(async (change: Edit) => {
  const current = rows.find((row) => row.id === change.id)!;
  const item = transitionMemory(
    current,
    change.action === "retryErase" ? { action: "finishErase" } : change,
    change.revision,
    savedAt
  );
  rows = rows.map((row) => (row.id === item.id ? item : row));

  return Response.json(
    { item, generation: ++generation },
    { status: item.status === "erasing" ? 202 : 200 }
  );
});

const search = mock(
  async (_query: string, _limit?: number): Promise<SearchResponse> => response(initial)
);
const votes = new Map<string, MemoryFeedbackRow>();
const vote = mock(
  async (input: RecordMemoryFeedbackInput): Promise<Result<MemoryFeedbackRow, string>> => {
    const previous = votes.get(input.memoryId);
    const row: MemoryFeedbackRow = {
      id: "e4180f0e-89f4-49cf-a094-3356c1308799",
      user_id: "owner",
      memory_id: input.memoryId,
      signal: input.signal,
      source: input.source,
      note: previous?.signal === input.signal ? previous.note : null,
      note_approved_at: previous?.signal === input.signal ? previous.note_approved_at : null,
      shared_memory: null,
      memory_shared_at: null,
      revision: (previous?.revision ?? 0) + 1,
      created_at: "2026-09-24T00:00:00Z",
      updated_at: "2026-09-24T00:00:00Z",
    };
    votes.set(input.memoryId, row);

    return { data: row, error: null };
  }
);
const neverSave = mock(async () => ({ data: null, error: "Unexpected save" }));

mock.module("@/lib/memory/actions", () => ({
  getCurrentUserMemories: neverSave,
  getCurrentUserMemoriesBySearch: search,
}));
mock.module("@/app/actions/memory-feedback", () => ({
  actionRecordMemoryFeedback: vote,
  actionApproveFeedbackNote: neverSave,
  actionRemoveFeedbackNote: neverSave,
  actionRemoveMemoryFeedback: neverSave,
  actionPreviewFeedbackMemory: neverSave,
  actionShareFeedbackMemory: neverSave,
  actionRemoveSharedFeedbackMemory: neverSave,
}));

// Browser APIs used by Radix that JSDOM does not install on globalThis.
Object.assign(globalThis, {
  CustomEvent: window.CustomEvent,
  NodeFilter: window.NodeFilter,
  HTMLInputElement: window.HTMLInputElement,
  HTMLFormElement: window.HTMLFormElement,
  HTMLSelectElement: window.HTMLSelectElement,
  DocumentFragment: window.DocumentFragment,
  Option: window.Option,
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});
HTMLElement.prototype.scrollIntoView = () => {};
HTMLElement.prototype.hasPointerCapture = () => false;
HTMLElement.prototype.releasePointerCapture = () => {};

const { MemoryLens } = await import("@/components/memory/memory-lens");
const { MemoryLensCard } = await import("@/components/memory/memory-lens-card");
const originalFetch = globalThis.fetch;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });

  return { promise, resolve };
}

beforeEach(() => {
  rows = initial.map(asRecord);
  enabled = true;
  generation = 0;
  list.mockClear();
  patch.mockClear();
  overview.mockClear();
  review.mockClear();
  edit.mockClear();
  search.mockReset().mockResolvedValue(response(initial));
  vote.mockClear();
  neverSave.mockClear();
  votes.clear();
  globalThis.fetch = mock(async (url: string | URL | Request, init?: RequestInit) => {
    const parsed = new URL(String(url), "http://localhost");
    if (parsed.pathname === "/api/memory/lens-overview") return overview();
    if (parsed.pathname === "/api/memory/lifecycle") {
      if (init?.method === "POST") return edit(JSON.parse(String(init.body)));
      if (init?.method === "PATCH") return patch(JSON.parse(String(init.body)));
      const view = parsed.searchParams.get("view");
      if (view === "consent") return Response.json({ enabled, generation });
      if (view === "review") return review(parsed.searchParams.get("since"));
      if (view === "active" || view === "archived") return list(view);
    }
    if (parsed.pathname !== "/api/memory/feedback") throw new Error("Unexpected request");

    return Response.json({ row: votes.get(parsed.searchParams.get("memoryId")!) ?? null });
  }) as typeof fetch;
});
afterEach(() => {
  cleanup();
  jest.useRealTimers();
  globalThis.fetch = originalFetch;
});

describe("memory search page", () => {
  test("initial results show real card text in recency order", async () => {
    const ui = render(<MemoryLens />);
    await waitForElement(() => ui.queryByRole("list", { name: "Memory list" }));
    const items = within(ui.getByRole("list", { name: "Memory list" })).getAllByRole("listitem");

    expect(items[0]!.textContent).toContain("Coffee preference");
    expect(items[1]!.textContent).toContain("Green tea preference");
    expect(ui.getByText("2 memories")).toBeTruthy();
    expect(list).toHaveBeenCalledTimes(1);
    expect(search).not.toHaveBeenCalled();
  });

  test("typing is debounced for 350 ms, uses the final trimmed query, and clearing returns to the list", async () => {
    jest.useFakeTimers();
    const ui = render(<MemoryLens />);
    await act(async () => {});
    const input = ui.getByRole("searchbox", { name: "Search memories" });

    for (const query of ["t", "te", " tea "]) {
      fireEvent.change(input, { target: { value: query } });
      await act(async () => {
        jest.advanceTimersByTime(100);
      });
    }
    expect(search).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(249);
    });
    expect(search).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith("tea", 100);
    fireEvent.change(input, { target: { value: "   " } });
    await act(async () => {
      jest.advanceTimersByTime(350);
    });
    expect(list).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledTimes(1);
    ui.unmount();
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(search).toHaveBeenCalledTimes(1);
  });

  test("unmount cancels an unsent debounced search", async () => {
    jest.useFakeTimers();
    const ui = render(<MemoryLens />);
    await act(async () => {});
    fireEvent.change(ui.getByRole("searchbox"), { target: { value: "tea" } });
    ui.unmount();
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(search).not.toHaveBeenCalled();
  });

  test("a slow older search cannot overwrite the newest query's results", async () => {
    const old = deferred<SearchResponse>();
    search.mockImplementationOnce(() => old.promise);
    const ui = render(<MemoryLens searchQuery="tea" />);
    await waitFor(() => expect(search).toHaveBeenCalledWith("tea", 5));
    search.mockResolvedValueOnce(response([{ id: "new-result", memory: "Fresh coffee result" }]));
    ui.rerender(<MemoryLens searchQuery="coffee" />);
    await waitForElement(() => ui.queryByText("Fresh coffee result"));
    await act(async () => {
      old.resolve(response([{ id: "stale-result", memory: "Stale tea result" }]));
    });

    expect(ui.getByText("Fresh coffee result")).toBeTruthy();
    expect(ui.queryByText("Stale tea result")).toBeNull();
  });

  test("a stale failure cannot erase a later successful search", async () => {
    const old = deferred<SearchResponse>();
    search.mockImplementationOnce(() => old.promise);
    const ui = render(<MemoryLens searchQuery="old" />);
    search.mockResolvedValueOnce(response([{ id: "latest", memory: "Latest memory" }]));
    ui.rerender(<MemoryLens searchQuery="new" />);
    await waitForElement(() => ui.queryByText("Latest memory"));
    await act(async () => {
      old.resolve({ data: null, error: "Old failure" });
    });
    expect(ui.getByText("Latest memory")).toBeTruthy();
    expect(ui.queryByText("Old failure")).toBeNull();
  });

  test("refresh fetches the active query again and replaces old results", async () => {
    const ui = render(<MemoryLens searchQuery="tea" searchLimit={25} />);
    await waitForElement(() => ui.queryByText("Green tea preference"));
    search.mockResolvedValueOnce(response([{ id: "updated", memory: "Updated tea preference" }]));
    fireEvent.click(ui.getByRole("button", { name: "Refresh memory list" }));
    await waitForElement(() => ui.queryByText("Updated tea preference"));
    expect(ui.queryByText("Green tea preference")).toBeNull();
    expect(search).toHaveBeenLastCalledWith("tea", 25);
  });

  test("relevance and recency menus reorder displayed cards without another search", async () => {
    const ui = render(<MemoryLens searchQuery="preference" />);
    await waitForElement(() => ui.queryByText("Green tea preference"));
    fireEvent.keyDown(ui.getByRole("combobox", { name: "Sort by" }), { key: "ArrowDown" });
    fireEvent.click(await waitForElement(() => ui.queryByRole("option", { name: "Relevance" })));
    let items = within(ui.getByRole("list", { name: "Memory list" })).getAllByRole("listitem");
    expect(items[0]!.textContent).toContain("Green tea preference");
    expect(ui.getByText("95% match")).toBeTruthy();
    fireEvent.keyDown(ui.getByRole("combobox", { name: "Sort by" }), { key: "ArrowDown" });
    fireEvent.click(
      await waitForElement(() => ui.queryByRole("option", { name: "Recently added" }))
    );
    items = within(ui.getByRole("list", { name: "Memory list" })).getAllByRole("listitem");
    expect(items[0]!.textContent).toContain("Coffee preference");
    expect(ui.queryByText("95% match")).toBeNull();
    expect(search).toHaveBeenCalledTimes(1);
  });

  test("a new query resets pagination to its first page", async () => {
    const many = Array.from({ length: 21 }, (_, index) => ({
      id: `memory-${index}`,
      memory: `Result ${index}`,
    }));
    search.mockResolvedValue(response(many));
    const ui = render(<MemoryLens paginate searchQuery="first" searchLimit={100} />);
    await waitForElement(() => ui.queryByText("Showing 1–10 of 21"));
    fireEvent.click(ui.getByRole("button", { name: "Next page" }));
    expect(ui.getByText("Showing 11–20 of 21")).toBeTruthy();
    ui.rerender(<MemoryLens paginate searchQuery="second" searchLimit={100} />);
    await waitFor(() => expect(search).toHaveBeenLastCalledWith("second", 100));
    await waitForElement(() => ui.queryByText("Showing 1–10 of 21"));
    expect(ui.getByText("Result 0")).toBeTruthy();
    expect(ui.queryByText("Result 10")).toBeNull();
  });

  test("rate-limit errors are visible and refresh can recover", async () => {
    search.mockResolvedValueOnce({ data: null, error: "Too many search requests" });
    const ui = render(<MemoryLens searchQuery="tea" />);
    await waitFor(() =>
      expect(ui.getByRole("alert").textContent).toContain("Too many search requests")
    );
    fireEvent.click(ui.getByRole("button", { name: "Refresh memory list" }));
    await waitForElement(() => ui.queryByText("Green tea preference"));
    expect(ui.queryByRole("alert")).toBeNull();
  });

  test("a search with no matches has a search-specific empty state", async () => {
    search.mockResolvedValueOnce(response([]));
    const ui = render(<MemoryLens searchQuery="nothing" />);
    await waitForElement(() => ui.queryByText("No memories match this search."));
    expect(ui.queryByText(/No memories yet/)).toBeNull();
  });
});

function openTab(ui: ReturnType<typeof render>, name: string) {
  fireEvent.mouseDown(ui.getByRole("tab", { name }), { button: 0, ctrlKey: false });
}

describe("memory management and voting", () => {
  test("a delayed refresh cannot republish a memory after archive", async () => {
    const ui = render(<MemoryLens />);
    const card = (await waitForElement(() => ui.queryByText("Coffee preference"))).closest(
      "article"
    )!;
    const stale = Response.json({ enabled, generation, items: rows });
    const pending = deferred<Response>();
    list.mockImplementationOnce(() => pending.promise);
    fireEvent.click(within(card).getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(ui.queryByText("Coffee preference")).toBeNull();
    await act(async () => pending.resolve(stale));
    expect(ui.queryByText("Coffee preference")).toBeNull();
    expect(ui.getByRole("alert").textContent).toContain("Could not load memories");
    fireEvent.click(ui.getByRole("button", { name: "Refresh list" }));
    expect(await waitForElement(() => ui.queryByText("Green tea preference"))).toBeTruthy();
    expect(ui.queryByText("Coffee preference")).toBeNull();
  });

  test("archiving the last item on the final page returns to a populated page", async () => {
    rows = Array.from({ length: 11 }, (_, index) =>
      asRecord({ id: `memory-${index}`, memory: `Page result ${index}` })
    );
    const ui = render(<MemoryLens paginate />);
    expect(await waitForElement(() => ui.queryByText("Showing 1–10 of 11"))).toBeTruthy();
    fireEvent.click(ui.getByRole("button", { name: "Next page" }));
    expect(ui.getByText("Showing 11–11 of 11")).toBeTruthy();
    fireEvent.click(ui.getByRole("button", { name: "Archive" }));
    expect(await waitForElement(() => ui.queryByText("Showing 1–10 of 10"))).toBeTruthy();
    expect(ui.queryByText("Page result 10")).toBeNull();
    expect(ui.getByText("Page result 0")).toBeTruthy();
    expect(edit).toHaveBeenCalledTimes(1);
  });

  test("repeated clicks while an archive is pending issue only one write", async () => {
    const pending = deferred<Response>();
    edit.mockImplementationOnce(() => pending.promise);
    const saved = mock(() => {});
    const ui = render(
      <MemoryLensCard memory={initial[0]!} record={rows[0]!} generation={0} onResult={saved} />
    );
    const button = ui.getByRole("button", { name: "Archive" });

    fireEvent.click(button);
    fireEvent.click(button);
    expect(edit).toHaveBeenCalledTimes(1);
    expect(saved).not.toHaveBeenCalled();
    expect(button.hasAttribute("disabled")).toBe(true);
    const item = transitionMemory(rows[0]!, { action: "archive" }, 0, savedAt);
    await act(async () => pending.resolve(Response.json({ item, generation: 1 })));
    expect(saved).toHaveBeenCalledTimes(1);
  });

  test("archive affects only the selected result and is reversible with history", async () => {
    const ui = render(<MemoryLens />);
    const card = (await waitForElement(() => ui.queryByText("Coffee preference"))).closest(
      "article"
    )!;
    expect(ui.queryByRole("button", { name: /erase/i })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Archive" }));
    expect(await waitForElement(() => ui.queryByText("1 memory"))).toBeTruthy();
    expect(edit).toHaveBeenCalledWith({
      id: "newer",
      generation: 0,
      revision: 0,
      action: "archive",
    });
    expect(ui.queryByText("Coffee preference")).toBeNull();
    expect(ui.getByText("Green tea preference")).toBeTruthy();
    expect(vote).not.toHaveBeenCalled();
    openTab(ui, "Archived");
    fireEvent.click(await waitForElement(() => ui.queryByRole("button", { name: "Restore" })));
    expect(
      await waitForElement(() => ui.queryByText("No archived memories or erasures."))
    ).toBeTruthy();
    expect(edit).toHaveBeenLastCalledWith({
      id: "newer",
      generation: 1,
      revision: 1,
      action: "restore",
    });
    openTab(ui, "Active");
    expect(await waitForElement(() => ui.queryByText("2 memories"))).toBeTruthy();
    expect(ui.getByText(/Restored ·/)).toBeTruthy();
    expect(ui.getByText(/Archived ·/)).toBeTruthy();
  });

  test.each(["error", "invalid", "throw"])(
    "failed archive (%s) reports an error and allows retry without claiming success",
    async (failure) => {
      if (failure === "throw") edit.mockRejectedValueOnce(new Error("Offline"));
      else
        edit.mockResolvedValueOnce(
          failure === "error"
            ? Response.json({ error: "Rate limited" }, { status: 429 })
            : Response.json({ generation: 0, item: rows[0] })
        );
      rows = [rows[0]!];
      const ui = render(<MemoryLens />);
      fireEvent.click(await waitForElement(() => ui.queryByRole("button", { name: "Archive" })));
      expect(await waitForElement(() => ui.queryByRole("alert"))).toBeTruthy();
      expect(await waitForElement(() => ui.queryByText("Green tea preference"))).toBeTruthy();
      expect(ui.queryByText(/Archived. Open Archived/)).toBeNull();
      fireEvent.click(ui.getByRole("button", { name: "Archive" }));
      await waitForElement(() => ui.queryByText(/Archived. Open Archived/));
      expect(edit).toHaveBeenCalledTimes(2);
    }
  );

  test("up/down votes target the right memory, one selected vote is shown, and repeating it does not write again", async () => {
    const ui = render(<MemoryLensCard memory={initial[0]!} />);
    const up = ui.getByRole("button", { name: "Good memory" });
    await waitFor(() => expect(up.hasAttribute("disabled")).toBe(false));
    fireEvent.click(up);
    await waitFor(() => expect(up.getAttribute("aria-pressed")).toBe("true"));
    expect(vote).toHaveBeenLastCalledWith({
      memoryId: "older",
      signal: "up",
      source: "memory_lens",
    });
    fireEvent.click(ui.getByRole("button", { name: "Close feedback" }));
    fireEvent.click(up);
    expect(vote).toHaveBeenCalledTimes(1);
    fireEvent.click(ui.getByRole("button", { name: "Close feedback" }));
    const down = ui.getByRole("button", { name: "Bad memory" });
    fireEvent.click(down);
    await waitFor(() => expect(down.getAttribute("aria-pressed")).toBe("true"));
    expect(up.getAttribute("aria-pressed")).toBe("false");
    expect(vote).toHaveBeenLastCalledWith({
      memoryId: "older",
      signal: "down",
      source: "memory_lens",
    });
    expect(neverSave).not.toHaveBeenCalled();
  });

  test("a failed vote shows an error without pretending it was saved", async () => {
    vote.mockResolvedValueOnce({ data: null, error: "Too many feedback requests" });
    const ui = render(<MemoryLensCard memory={initial[0]!} />);
    const down = ui.getByRole("button", { name: "Bad memory" });
    await waitFor(() => expect(down.hasAttribute("disabled")).toBe(false));
    fireEvent.click(down);
    await waitFor(() =>
      expect(ui.getByRole("alert").textContent).toBe("Too many feedback requests")
    );
    expect(down.getAttribute("aria-pressed")).toBe("false");
    expect(ui.queryByText("Vote saved")).toBeNull();
  });
});

describe("memory history", () => {
  test("corrections retain unknown provenance and distinguish user input from inference", async () => {
    rows[1]!.source = {
      kind: "inferred",
      speaker: "assistant",
      threadId: "thread-a",
      messageId: "message-b",
    };
    const ui = render(<MemoryLens />);
    const card = (await waitForElement(() => ui.queryByText("Green tea preference"))).closest(
      "article"
    )!;
    expect(within(card).getByText("Source unknown")).toBeTruthy();
    expect(ui.getByText("Inferred · Assistant message")).toBeTruthy();
    expect(ui.getByText("Message · message-b")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "Correct" }));
    const input = ui.getByLabelText("Correct this memory");
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: "Escape" });
    const reopen = within(card).getByRole("button", { name: "Correct" });
    expect(document.activeElement).toBe(reopen);
    fireEvent.click(reopen);
    fireEvent.change(ui.getByLabelText("Correct this memory"), {
      target: { value: "  Rooibos on weekends  " },
    });
    fireEvent.click(ui.getByRole("button", { name: "Save correction" }));
    expect(await waitForElement(() => ui.queryByText("Your correction"))).toBeTruthy();
    expect(edit).toHaveBeenCalledWith({
      id: "older",
      action: "correct",
      generation: 0,
      revision: 0,
      text: "Rooibos on weekends",
    });
    expect(ui.getByText("Rooibos on weekends")).toBeTruthy();
    expect(ui.getByText("Green tea preference").closest("details")).toBeTruthy();
    expect(ui.getByText("Source unknown · Revision 0")).toBeTruthy();
  });

  test("a lost erase acknowledgement refreshes the owner view without restoring the removed text", async () => {
    rows = [transitionMemory(rows[1]!, { action: "archive" }, 0, savedAt)];
    const ui = render(<MemoryLens />);
    await waitForElement(() => ui.queryByText(/No active memories/));
    openTab(ui, "Archived");
    fireEvent.click(
      await waitForElement(() => ui.queryByRole("button", { name: "Erase permanently" }))
    );
    edit.mockImplementationOnce(async () => {
      rows = [transitionMemory(rows[0]!, { action: "erase" }, 1, savedAt)];
      generation += 1;
      throw new Error("Lost acknowledgement");
    });
    fireEvent.click(ui.getByRole("button", { name: "Confirm permanent erase" }));
    await waitForElement(() => ui.queryByText(/Could not confirm this change/));
    await waitForElement(() => ui.queryByRole("button", { name: "Retry erasure" }));
    expect(ui.queryByText("Coffee preference")).toBeNull();
    expect(ui.queryByText("Restore")).toBeNull();
    expect(edit).toHaveBeenCalledTimes(1);
  });

  test("a concurrent correction fails closed and a refresh fetches the newer version", async () => {
    const ui = render(<MemoryLens />);
    const card = (await waitForElement(() => ui.queryByText("Coffee preference"))).closest(
      "article"
    )!;
    fireEvent.click(within(card).getByRole("button", { name: "Correct" }));
    fireEvent.change(ui.getByLabelText("Correct this memory"), { target: { value: "Lemon" } });
    rows[1] = transitionMemory(rows[1]!, { action: "correct", text: "Herbal tea" }, 0, savedAt);
    generation += 1;
    edit.mockResolvedValueOnce(Response.json({}, { status: 409 }));
    fireEvent.click(ui.getByRole("button", { name: "Save correction" }));
    expect((await waitForElement(() => ui.queryByRole("alert"))).textContent).toContain(
      "Your memories changed"
    );
    expect(await waitForElement(() => ui.queryByText("Herbal tea"))).toBeTruthy();
    expect(ui.queryByDisplayValue("Lemon")).toBeNull();
    expect(edit).toHaveBeenCalledTimes(1);
  });

  test("off allows explicit erase, cancel, pending propagation and retry without disclosing the erased text", async () => {
    enabled = false;
    rows[1] = transitionMemory(rows[1]!, { action: "archive" }, 0, savedAt);
    const ui = render(<MemoryLens />);
    await waitForElement(() => ui.queryByText("Green tea preference"));
    openTab(ui, "Archived");
    const erase = await waitForElement(() =>
      ui.queryByRole("button", { name: "Erase permanently" })
    );
    expect(ui.queryByRole("button", { name: "Restore" })).toBeNull();
    fireEvent.click(erase);
    expect(edit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(ui.getByRole("button", { name: "Cancel" }));
    fireEvent.click(ui.getByRole("button", { name: "Cancel" }));
    expect(edit).not.toHaveBeenCalled();
    fireEvent.click(ui.getByRole("button", { name: "Erase permanently" }));
    fireEvent.click(ui.getByRole("button", { name: "Confirm permanent erase" }));
    const retry = await waitForElement(() => ui.queryByRole("button", { name: "Retry erasure" }));
    expect(edit).toHaveBeenCalledWith({
      id: "newer",
      revision: 1,
      generation: 0,
      action: "erase",
      confirmErase: true,
    });
    expect(ui.getByText(/Index removal still needs confirmation/)).toBeTruthy();
    expect(ui.queryByText("Coffee preference")).toBeNull();
    expect(ui.queryByText("Source and history")).toBeNull();
    fireEvent.click(retry);
    expect(
      await waitForElement(() => ui.queryByText("Saved history and search entry removed."))
    ).toBeTruthy();
    expect(edit).toHaveBeenLastCalledWith({
      id: "newer",
      revision: 2,
      generation: 1,
      action: "retryErase",
      confirmErase: true,
    });
    expect(ui.getByText(/backups can’t be verified/)).toBeTruthy();
    expect(ui.queryByRole("button", { name: "Retry erasure" })).toBeNull();
    expect(ui.queryByText("Coffee preference")).toBeNull();
  });

  test("stale search hits cannot reveal an archived item or an old revision", async () => {
    rows[1] = transitionMemory(rows[1]!, { action: "correct", text: "Herbal tea" }, 0, savedAt);
    rows[0] = transitionMemory(rows[0]!, { action: "archive" }, 0, savedAt);
    jest.useFakeTimers();
    const ui = render(<MemoryLens />);
    await act(async () => {});
    fireEvent.change(ui.getByRole("searchbox"), { target: { value: "preference" } });
    await act(async () => {
      jest.advanceTimersByTime(350);
    });
    expect(search).toHaveBeenCalledTimes(1);
    expect(ui.getByText("No memories match this search.")).toBeTruthy();
    expect(ui.queryByText("Green tea preference")).toBeNull();
    expect(ui.queryByText("Coffee preference")).toBeNull();
  });
});

describe("memory trust", () => {
  test("the account switch stops semantic search, summary and review but permits local filtering and archive", async () => {
    const ui = render(<MemoryLens showPageOverview />);
    const saved = await waitForElement(() => ui.queryByRole("switch", { name: "Saved memory" }));
    expect(ui.getByRole("switch", { name: "Page summary" })).toBeTruthy();
    fireEvent.click(saved);
    await waitForElement(() => ui.queryByText(/Memory is off. Filtering matches exact text/));
    expect(patch).toHaveBeenCalledWith({ enabled: false, generation: 0 });
    expect(ui.queryByRole("switch", { name: "Page summary" })).toBeNull();
    expect(ui.queryByText("Correct")).toBeNull();
    expect(ui.queryByLabelText("Good memory")).toBeNull();
    fireEvent.change(ui.getByRole("searchbox"), { target: { value: "green" } });
    await waitForElement(() => ui.queryByText("1 memory"));
    expect(ui.getByText("Green tea preference")).toBeTruthy();
    expect(search).not.toHaveBeenCalled();
    fireEvent.click(ui.getByRole("button", { name: "Archive" }));
    await waitForElement(() => ui.queryByText("Coffee preference"));
    expect(edit).toHaveBeenCalledWith({
      id: "older",
      action: "archive",
      revision: 0,
      generation: 1,
    });
    openTab(ui, "Review");
    expect(ui.getByText(/Turn it on to review changes/)).toBeTruthy();
    expect(review).not.toHaveBeenCalled();
    expect(overview).not.toHaveBeenCalled();
    fireEvent.click(ui.getByRole("switch", { name: "Saved memory" }));
    await waitForElement(() => ui.queryByRole("button", { name: "Review memories" }));
    expect(patch).toHaveBeenLastCalledWith({ enabled: true, generation: 2 });
  });

  test("turning off works while the index is pending and its late reply is ignored", async () => {
    const pending = deferred<Response>();
    list.mockImplementationOnce(() => pending.promise);
    const ui = render(<MemoryLens />);
    fireEvent.click(await waitForElement(() => ui.queryByRole("switch", { name: "Saved memory" })));
    await waitForElement(() => ui.queryByText(/Memory is off. Filtering matches exact text/));
    await act(async () =>
      pending.resolve(Response.json({ generation: 0, enabled: true, items: rows }))
    );
    expect(ui.queryByText("Correct")).toBeNull();
    expect(patch).toHaveBeenCalledWith({ enabled: false, generation: 0 });
  });

  test("a failed full list does not imply an empty collection or prevent switching memory off", async () => {
    list.mockResolvedValueOnce(Response.json({ error: "Snapshot unavailable" }, { status: 503 }));
    const ui = render(<MemoryLens />);
    expect((await waitForElement(() => ui.queryByRole("alert"))).textContent).toContain(
      "Could not load memories"
    );
    expect(ui.queryByText(/No active memories/)).toBeNull();
    fireEvent.click(await waitForElement(() => ui.queryByRole("switch", { name: "Saved memory" })));
    await waitForElement(() => ui.queryByText(/Memory is off. Filtering matches exact text/));
    expect(patch).toHaveBeenCalledWith({ enabled: false, generation: 0 });
  });

  test("a stale off request rechecks the server without claiming success", async () => {
    patch.mockResolvedValueOnce(Response.json({}, { status: 409 }));
    const ui = render(<MemoryLens />);
    fireEvent.click(await waitForElement(() => ui.queryByRole("switch", { name: "Saved memory" })));
    await waitForElement(() => ui.queryByText(/setting could not be confirmed/));
    const saved = (await waitForElement(() =>
      ui.queryByRole("switch", { name: "Saved memory" })
    )) as HTMLInputElement;
    expect(saved.checked).toBe(true);
    expect(list).toHaveBeenCalledTimes(2);
  });

  test("invalidation cancels an outstanding summary even if the same IDs are still active", async () => {
    const response = deferred<Response>();
    overview.mockImplementationOnce(() => response.promise);
    const ui = render(<MemoryLens showPageOverview />);
    fireEvent.click(await waitForElement(() => ui.queryByRole("switch", { name: "Page summary" })));
    await waitFor(() => expect(overview).toHaveBeenCalledTimes(1));
    const call = (
      globalThis.fetch as unknown as { mock: { calls: [string, RequestInit][] } }
    ).mock.calls.find(([url]) => url.endsWith("/lens-overview"));
    rows[0] = transitionMemory(rows[0]!, { action: "correct", text: "Herbal tea" }, 0, savedAt);
    generation++;
    await act(async () => {
      window.dispatchEvent(new window.Event("organic:memory-changed"));
    });
    expect(await waitForElement(() => ui.queryByText("Herbal tea"))).toBeTruthy();
    expect(call?.[1].signal?.aborted).toBe(true);
    await act(async () => response.resolve(Response.json({ overview: "Obsolete summary" })));
    expect(ui.queryByText("Obsolete summary")).toBeNull();
    fireEvent.click(ui.getByRole("switch", { name: "Page summary" }));
    expect(await waitForElement(() => ui.queryByText("Current page"))).toBeTruthy();
  });

  test("manual review cites active revisions and advances only after a complete review", async () => {
    const proposal = {
      type: "conflict",
      subject: "owner",
      scope: "breakfast",
      reason: "These may apply on different days.",
      disposition: "clarify",
      memoryIds: rows.map((row) => row.id),
      evidence: rows.map(({ id, source, revision }) => ({ id, source, revision })),
    };
    review.mockResolvedValueOnce(
      Response.json({
        generation,
        sequence: 4,
        groupsConsidered: 1,
        omittedGroups: 1,
        proposals: [proposal],
      })
    );
    const ui = render(<MemoryLens />);
    await waitForElement(() => ui.queryByText("2 memories"));
    openTab(ui, "Review");
    expect(review).not.toHaveBeenCalled();
    fireEvent.click(ui.getByRole("button", { name: "Review memories" }));
    expect(
      await waitForElement(() => ui.queryByText(/Conflicting details · Needs clarification/))
    ).toBeTruthy();
    expect(ui.getByText(/Review incomplete/)).toBeTruthy();
    expect(ui.getByText(/Scope · breakfast/)).toBeTruthy();
    expect(ui.getByText("Coffee preference").tagName).toBe("BLOCKQUOTE");
    expect(ui.getByText("Green tea preference").tagName).toBe("BLOCKQUOTE");
    expect(ui.queryByText("Correct")).toBeNull();
    expect(ui.queryByText("Archive")).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "Review memories" }));
    await waitForElement(() => ui.queryByRole("button", { name: "Review new changes" }));
    openTab(ui, "Active");
    openTab(ui, "Review");
    expect(ui.queryByText(/No suggestions/)).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "Review new changes" }));
    expect(review.mock.calls.map(([since]) => since)).toEqual([null, null, "5"]);
    await waitForElement(() => ui.queryByText(/No suggestions/));
    expect(edit).not.toHaveBeenCalled();
  });

  test("a proposal citing a stale revision cannot be displayed", async () => {
    review.mockResolvedValueOnce(
      Response.json({
        generation,
        sequence: 1,
        groupsConsidered: 1,
        omittedGroups: 0,
        proposals: [
          {
            type: "stale",
            subject: null,
            scope: null,
            disposition: "clarify",
            memoryIds: ["older"],
            reason: "Untrusted candidate",
            evidence: [{ id: "older", revision: 99, source: rows[0]!.source }],
          },
        ],
      })
    );
    const ui = render(<MemoryLens />);
    await waitForElement(() => ui.queryByText("2 memories"));
    openTab(ui, "Review");
    fireEvent.click(ui.getByRole("button", { name: "Review memories" }));
    expect((await waitForElement(() => ui.queryByRole("alert"))).textContent).toContain(
      "Your memories changed"
    );
    expect(ui.queryByText("Untrusted candidate")).toBeNull();
    expect(edit).not.toHaveBeenCalled();
  });
});
