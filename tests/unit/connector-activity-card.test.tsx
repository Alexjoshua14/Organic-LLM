import type { UIMessage } from "ai";

import { afterAll, afterEach, expect, test } from "bun:test";
import { cleanup, fireEvent } from "@testing-library/react";

import { ChatMessage } from "@/components/chat/chat-message";

import { installBrowserMedia } from "../helpers/browser-media";
import { render } from "../helpers/render";

afterAll(installBrowserMedia());
afterEach(cleanup);

test("keeps one connector card and its open receipt across an Ergon read and write", () => {
  const issue = { id: "ATLAS-4", url: "https://example.com/issue/ATLAS-4", title: "Star chart" };
  const read = {
    type: "tool-ergon_list_issues",
    toolCallId: "read",
    state: "output-available",
    input: { project: "Atlas" },
    output: { issues: [issue] },
  } as const;
  const write = {
    type: "tool-ergon_save_comment",
    toolCallId: "write",
    input: { issueId: issue.id, body: "Ready to review." },
  } as const;
  const viewMessage = (writePart: UIMessage["parts"][number]) => (
    <ChatMessage
      embedded
      message={{
        id: "message",
        role: "assistant",
        parts: [
          { type: "reasoning", text: "Read before writing." },
          read,
          { type: "step-start" },
          writePart,
        ],
      }}
      showActions={false}
    />
  );

  const view = render(viewMessage({ ...write, state: "input-available" }));
  const card = view.container.querySelector("[data-connector='ergon']");
  const details = view.getByRole("button", { name: /Activity trace for Ergon/ });

  expect(view.container.querySelectorAll("[data-connector='ergon']")).toHaveLength(1);
  expect(card?.getAttribute("data-has-writes")).toBe("true");
  // A write is told by its pencil and verb, never by a coloured outline or rail.
  expect(card?.outerHTML).not.toMatch(/border-(s-)?(accent|destructive)/);
  expect(view.getByRole("status").textContent).toContain("Commenting on ATLAS-4");
  expect(view.queryByRole("button", { name: `Open Ergon ticket ${issue.id}` })).toBeNull();

  fireEvent.click(details);
  expect(view.getByRole("button", { name: `Open Ergon ticket ${issue.id}` })).toBeTruthy();

  view.rerender(
    viewMessage({
      ...write,
      state: "output-available",
      output: { id: "comment", body: write.input.body },
    })
  );
  expect(view.container.querySelector("[data-connector='ergon']")).toBe(card);
  expect(view.getByRole("button", { name: /Activity trace for Ergon/ })).toBe(details);
  expect(details.getAttribute("aria-expanded")).toBe("true");
  expect(view.getByRole("status").textContent).toContain("Commented on ATLAS-4");
  expect(view.getByText("Ready to review.")).toBeTruthy();
});

test("shimmers only live Ergon rows and settles them when the reply ends", () => {
  const viewMessage = (isStreaming: boolean) => (
    <ChatMessage
      embedded
      isStreaming={isStreaming}
      showActions={false}
      message={{
        id: "interrupted",
        role: "assistant",
        parts: [
          {
            type: "tool-ergon_list_issues",
            toolCallId: "finished",
            state: "output-available",
            input: {},
            output: { issues: [] },
          },
          {
            type: "tool-ergon_save_issue",
            toolCallId: "running",
            state: "input-available",
            input: { title: "Map the observatory" },
          },
          {
            type: "tool-ergon_save_issue",
            toolCallId: "preparing",
            state: "input-streaming",
          },
        ],
      }}
    />
  );

  const view = render(viewMessage(true));
  expect(view.getByRole("status").textContent).toContain("Running");
  // Collapsed, only the header verb moves; the trace holds one row per call.
  expect(view.container.querySelectorAll(".connector-activity-shimmer")).toHaveLength(0);
  fireEvent.click(view.getByRole("button", { name: /Activity trace for Ergon/ }));
  expect(view.container.querySelectorAll(".connector-activity-shimmer")).toHaveLength(2);
  expect(view.container.querySelector("[data-action-status='done'] .shiny-text")).toBeNull();

  view.rerender(viewMessage(false));
  expect(view.getByRole("status").textContent).toContain("Not confirmed");
  expect(view.container.querySelectorAll("[data-action-status='unconfirmed']")).toHaveLength(2);
  expect(view.container.querySelectorAll(".connector-activity-shimmer")).toHaveLength(0);
});

test("shows work split by thinking as one card, with every step in its trace", () => {
  const call = (name: string, input: object, output: object) =>
    ({
      type: `tool-ergon_${name}`,
      toolCallId: name,
      state: "output-available",
      input,
      output,
    }) as UIMessage["parts"][number];
  const view = render(
    <ChatMessage
      embedded
      message={{
        id: "one-line",
        role: "assistant",
        parts: [
          { type: "reasoning", text: "Find a label." },
          call("list_issue_labels", {}, { labels: [{ id: "a" }, { id: "b" }, { id: "c" }] }),
          { type: "reasoning", text: "Use the second one." },
          call("save_issue", { id: "ATLAS-2" }, { id: "ATLAS-2" }),
          { type: "reasoning", text: "Check it." },
          call("get_issue", { id: "ATLAS-2" }, { id: "ATLAS-2" }),
        ],
      }}
      showActions={false}
    />
  );

  expect(view.container.querySelectorAll("[data-connector='ergon']")).toHaveLength(1);
  // A finished reply shows its totals without counting up again.
  expect(view.container.querySelector("[data-summary-count]")?.textContent).toBe("3");
  expect(view.container.querySelectorAll("[data-clause-status='done']")).toHaveLength(3);

  fireEvent.click(view.getByRole("button", { name: /Activity trace for Ergon/ }));
  expect(view.container.querySelectorAll("[data-action-status='done']")).toHaveLength(3);
  expect(view.container.querySelector("[data-connector-summary]")).toBeNull();
});

test("folds repeated searches in the trace and opens them on request", () => {
  const search = (from: number): UIMessage["parts"][number] => ({
    type: "tool-ergon_list_issues",
    toolCallId: `search-${from}`,
    state: "output-available",
    input: { query: `chart ${from}` },
    output: { issues: [{ id: `ATLAS-${from}` }, { id: `ATLAS-${from + 1}` }] },
  });
  const view = render(
    <ChatMessage
      embedded
      message={{
        id: "searches",
        role: "assistant",
        parts: [search(1), { type: "reasoning", text: "Look again." }, search(2)],
      }}
      showActions={false}
    />
  );

  expect(view.container.querySelectorAll("[data-connector='ergon']")).toHaveLength(1);
  fireEvent.click(view.getByRole("button", { name: "2 actions · Activity trace for Ergon" }));
  const fold = view.getByRole("button", { name: /Found 3 issues · 2 lookups/ });

  expect(view.queryByText("Search query “chart 1”")).toBeNull();
  fireEvent.click(fold);
  expect(view.getByText("Search query “chart 1”")).toBeTruthy();
  expect(view.getByText("Search query “chart 2”")).toBeTruthy();
});
