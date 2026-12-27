import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { ErgonBoardView } from "@/components/chat/gen-ui/ergon/ErgonBoardView";
import { TicketBoard } from "@/components/jev-stage/ticket-board";
import { stageTicket } from "@/lib/jev-stage/ergon-ticket";
import { createJevApprovalPolicy } from "@/lib/jev-stage/approval-policy";
import { formatDueDate } from "@/lib/ergon/format";

afterEach(cleanup);
test("ticket details come from Ergon, with the secondary action routed for review", () => {
  const ticket = stageTicket(
    {
      id: "DEMO-12",
      title: "Review menus",
      status: "In Progress",
      priority: 2,
      project: "Dinners",
      labels: [{ name: "Planning" }],
      assignee: "Sam",
      dueDate: "2027-01-02",
      description: "Compare two menus.",
      attachments: [
        { url: "https://github.com/demo/menus/pull/12" },
        { url: "https://example.org/pull/4" },
      ],
    },
    "https://example.org"
  )!;
  const send = mock(async (_text: string) => true);
  const view = render(
    <TicketBoard send={send} tickets={new Map([[ticket.id, ticket]])}>
      <ErgonBoardView
        block={{
          type: "ergon-board",
          version: 1,
          title: "Tasks",
          columns: [{ id: "active", label: "Active" }],
          items: [
            {
              source: "ticket",
              id: ticket.id,
              stateType: "active",
              state: ticket.status,
              title: ticket.title,
              priority: "high",
            },
          ],
        }}
      />
    </TicketBoard>
  );
  expect(view.queryByText("Planning")).toBeNull();
  fireEvent.click(view.getByText("Review menus"));
  for (const text of [
    "Dinners",
    "Planning",
    "Sam",
    "High",
    formatDueDate(ticket.dueDate!),
    "Compare two menus.",
    "demo/menus#12",
  ])
    expect(view.container.textContent).toContain(text);
  expect(view.getByText("Open in Ergon").getAttribute("href")).toBe(
    "https://example.org/issue/DEMO-12"
  );
  const button = view.getByRole("button", { name: "Mark done" });
  expect(button.className).toContain("min-h-11");
  expect(button.className).not.toContain("bg-accent");
  fireEvent.click(button);
  const policy = createJevApprovalPolicy("openai/gpt-5-mini", send.mock.calls[0][0]);
  expect(policy("ergon_save_issue", { id: ticket.id, state: "Done" }, true)).not.toBeNull();
});
