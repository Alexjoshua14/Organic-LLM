import type { UIMessage } from "ai";
import type { SideTicket as SideTicketData } from "@/lib/chat/btw-tickets";

import { afterEach, describe, expect, mock, test } from "bun:test";
import { act, cleanup, fireEvent, renderHook } from "@testing-library/react";

import { BtwPanel } from "@/components/chat/btw/btw-panel";
import { SideTicket } from "@/components/chat/btw/side-ticket";
import { toBtwTurns } from "@/hooks/use-btw-session";
import { useSideTicket } from "@/hooks/use-side-ticket";
import { render } from "../helpers/render";

afterEach(cleanup);

function ticket(id: string, title = `Title of ${id}`): SideTicketData {
  return {
    ok: true,
    issue: {
      id,
      title,
      status: "Todo",
      overview: "What to build.",
      project: null,
      assignee: null,
      priority: null,
      dueDate: null,
      labels: [],
      openUrl: `https://ergon.example.com/issue/${id}`,
    },
    pullRequests: [],
  };
}

const user = (text: string): UIMessage => ({
  id: text,
  role: "user",
  parts: [{ type: "text", text }],
});

function lookup(callId: string, part: object, text?: string): UIMessage {
  return {
    id: `m-${callId}`,
    role: "assistant",
    parts: [
      { type: "tool-show_ticket", toolCallId: callId, input: { id: "x" }, ...part },
      ...(text ? [{ type: "text", text }] : []),
    ],
  } as UIMessage;
}

const opened = (callId: string, id: string, text?: string) =>
  lookup(callId, { state: "output-available", output: ticket(id) }, text);
const running = (callId: string) => lookup(callId, { state: "input-available" });
const failed = (callId: string, text?: string) =>
  lookup(
    callId,
    {
      state: "output-available",
      output: { ok: false, code: "not_found", message: "Ergon has no ticket COA-9." },
    },
    text
  );

describe("useSideTicket", () => {
  function setup(width: number) {
    const root = document.createElement("div");

    Object.defineProperty(root, "offsetWidth", { value: width });
    const chatRootRef = { current: root };

    return renderHook(
      (props: { messages: UIMessage[]; threadId: string }) =>
        useSideTicket({ ...props, chatRootRef }),
      { initialProps: { messages: [] as UIMessage[], threadId: "t1" } }
    );
  }

  test("opens when the lookup finishes, once, and stays closed after closing", () => {
    const { result, rerender } = setup(1_200);

    rerender({ messages: [running("a")], threadId: "t1" });
    expect(result.current.isOpen).toBe(false);

    rerender({ messages: [opened("a", "COA-1")], threadId: "t1" });
    expect(result.current).toMatchObject({ isOpen: true, beside: true });

    act(() => result.current.close());
    rerender({ messages: [opened("a", "COA-1", "Here it is.")], threadId: "t1" });
    expect(result.current.isOpen).toBe(false);

    rerender({ messages: [opened("a", "COA-1"), opened("b", "COA-1")], threadId: "t1" });
    expect(result.current.isOpen).toBe(true);
  });

  test("a failed lookup opens nothing", () => {
    const { result, rerender } = setup(1_200);

    rerender({ messages: [failed("a")], threadId: "t1" });
    expect(result.current.ticket).toBeNull();
  });

  test("outlives the side thread but not the chat it was opened in", () => {
    const { result, rerender } = setup(1_200);

    rerender({ messages: [opened("a", "COA-1")], threadId: "t1" });
    rerender({ messages: [], threadId: "t1" });
    expect(result.current.isOpen).toBe(true);

    rerender({ messages: [], threadId: "t2" });
    expect(result.current).toMatchObject({ isOpen: false, ticket: null });
  });

  test("uses the drawer when the chat itself is narrow", () => {
    const { result, rerender } = setup(700);

    rerender({ messages: [opened("a", "COA-1")], threadId: "t1" });
    expect(result.current).toMatchObject({ isOpen: true, beside: false });
  });
});

describe("side thread turns", () => {
  test("a follow-up names the ticket on screen, only after it opened", () => {
    expect(
      toBtwTurns([
        user("Show COA 1"),
        opened("a", "COA-1", "Opened."),
        user("Who owns it?"),
        failed("b", "No such ticket."),
        user("Never mind"),
      ])
    ).toEqual([
      { role: "user", text: "Show COA 1" },
      { role: "assistant", text: "Opened." },
      { role: "user", text: "(On screen beside the chat: COA-1)\n\nWho owns it?" },
      { role: "assistant", text: "No such ticket." },
      { role: "user", text: "Never mind" },
    ]);
  });
});

describe("BtwPanel ticket lookups", () => {
  const panel = (messages: UIMessage[], status: "streaming" | "ready", onShowTicket = mock()) => ({
    onShowTicket,
    view: render(
      <BtwPanel
        messages={messages}
        status={status}
        onClose={() => {}}
        onShowTicket={onShowTicket}
      />
    ),
  });

  test("shows the lookup while it runs", () => {
    const { view } = panel([user("Show COA 1"), running("a")], "streaming");

    expect(view.getByText("Opening ticket")).toBeTruthy();
  });

  test("keeps a row that brings the ticket back", () => {
    const { view, onShowTicket } = panel([user("Show COA 1"), opened("a", "COA-1")], "ready");

    expect(view.getByRole("status").textContent).toBe("Opened COA-1. Side answer ready");
    fireEvent.click(view.getByRole("button", { name: "Open COA-1: Title of COA-1" }));
    expect(onShowTicket).toHaveBeenCalledWith(ticket("COA-1"));
  });

  test("explains a failed lookup when the answer has no words of its own", () => {
    expect(panel([failed("a")], "ready").view.getByText("Ergon has no ticket COA-9.")).toBeTruthy();
    cleanup();
    expect(
      panel([failed("a", "It isn't there.")], "ready").view.queryByText(
        "Ergon has no ticket COA-9."
      )
    ).toBeNull();
  });
});

describe("SideTicket", () => {
  test("beside the chat it takes no focus, and Escape inside it closes only the ticket", () => {
    const onClose = mock();
    const pageEscape = mock((event: KeyboardEvent) => event.defaultPrevented);

    window.addEventListener("keydown", pageEscape);
    const view = render(<SideTicket beside open ticket={ticket("COA-1")} onClose={onClose} />);

    expect(view.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(document.body);
    expect(view.getByRole("complementary", { name: "Ergon ticket COA-1" })).toBeTruthy();

    fireEvent.keyDown(view.getByRole("button", { name: "Close ticket" }), { key: "Escape" });
    window.removeEventListener("keydown", pageEscape);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(pageEscape).toHaveReturnedWith(true);
  });

  test("otherwise it is a drawer: a named dialog that Escape closes", async () => {
    const onClose = mock();
    const view = render(
      <SideTicket open beside={false} ticket={ticket("COA-1")} onClose={onClose} />
    );
    const drawer = await view.findByRole("dialog", { name: "Title of COA-1" });

    expect(view.getByRole("button", { name: "Close ticket" })).toBeTruthy();
    fireEvent.keyDown(drawer, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
