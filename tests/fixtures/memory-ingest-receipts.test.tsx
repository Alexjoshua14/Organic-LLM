// Isolated from other AI SDK consumers by tests/integration/memory-lens.test.ts.
import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { act, cleanup, fireEvent, renderHook, waitFor } from "@testing-library/react";

import { render } from "../helpers/render";

import { ChatAIActionEnum } from "@/types/ai";

type Transport = {
  prepareSendMessagesRequest: (turn: { messages: unknown[]; id: string }) => unknown;
};
type Chat = {
  onData: (part: unknown) => void;
  onFinish: () => void;
  transport: { options: Transport };
};
let chat: Chat;
const archive = mock(async (_id: string, _revision: number) => ({ data: true, error: null }));
const receipts = "memory-ingest-filed:synthetic-thread";
const part = (revision: number) => ({
  type: "data-memoryCommitted",
  data: { id: "fictional-note", revision, text: `Synthetic receipt ${revision}` },
});

mock.module("ai", () => ({
  DefaultChatTransport: class {
    constructor(public options: Transport) {}
  },
}));
mock.module("@ai-sdk/react", () => ({
  useChat: (options: Chat) => {
    chat = options;

    return {
      messages: [],
      status: "ready",
      sendMessage: async (message: unknown) =>
        options.transport.options.prepareSendMessagesRequest({
          messages: [message],
          id: "synthetic-thread",
        }),
    };
  },
}));
mock.module("@/lib/chat/forget-memory", () => ({ forgetMemory: archive }));
mock.module("@/lib/llm/auto-model-router", () => ({ classifyTaskTier: () => "reflex" }));
mock.module("@/lib/llm/helpers", () => ({ getChatModel: () => ({ id: "fictional" }) }));
mock.module("@/lib/schemas/chat", () => ({ AUTO_CHAT_MODEL: "fictional" }));
mock.module("@/lib/user-settings", () => ({ getSettings: () => ({ zeroDataRetention: true }) }));

const { useMemoryIngestSession } = await import(
  "@/app/sandbox/prototypes/memory-ingest/_hooks/use-memory-ingest-session"
);
const { MemoryFiledRow } = await import(
  "@/app/sandbox/prototypes/memory-ingest/_components/MemoryFiledRow"
);
const { announceMemoryChange } = await import("@/components/memory/memory-change");

function useSession() {
  return useMemoryIngestSession({ chatId: "synthetic-thread", initialMessages: [] });
}

beforeEach(() => {
  archive.mockClear();
});
afterEach(() => {
  cleanup();
  window.sessionStorage.removeItem(receipts);
});

test("only the confirmed receipt animates, stays ephemeral, and Undo archives the displayed revision", async () => {
  window.sessionStorage.setItem(receipts, JSON.stringify([part(1).data]));
  const session = renderHook(useSession);
  expect(session.result.current.sessionFiled).toHaveLength(0);
  expect(window.sessionStorage.getItem(receipts)).toBeNull();
  await act(async () => session.result.current.sendIngest("Synthetic note"));
  act(() =>
    chat.onData({
      type: "data-aiAction",
      data: { action: ChatAIActionEnum.Tool, message: "Using tool: commit_memory" },
    })
  );
  expect(session.result.current.fsm.visual).not.toBe("writing_memory");
  act(() => chat.onData(part(0)));
  expect(session.result.current.filed).toBeNull();
  act(() => chat.onData(part(2)));
  act(() => chat.onData(part(1)));
  expect(session.result.current.filed?.text).toBe("Synthetic receipt 2");
  expect(session.result.current.sessionFiled).toHaveLength(1);
  expect(session.result.current.fsm.visual).toBe("writing_memory");
  expect(window.sessionStorage.getItem(receipts)).toBeNull();

  const ui = render(
    <MemoryFiledRow
      expanded
      filed={session.result.current.filed!}
      onForget={session.result.current.forgetFiled}
      onToggleExpand={() => {}}
    />
  );
  fireEvent.click(ui.getByRole("button", { name: "Undo save and archive this memory" }));
  await waitFor(() => expect(session.result.current.sessionFiled).toHaveLength(0));
  expect(archive).toHaveBeenCalledWith("fictional-note", 2);
  act(() => chat.onData(part(2)));
  expect(session.result.current.filed).toBeNull();
});

test("invalidation clears receipts and rejects late stream parts until a new enabled turn", async () => {
  const session = renderHook(useSession);
  await act(async () => session.result.current.sendIngest("Synthetic note"));
  act(() => chat.onData(part(1)));
  act(() => announceMemoryChange());
  expect(session.result.current.filed).toBeNull();
  expect(session.result.current.fsm.visual).toBe("idle_ready");
  act(() => chat.onData(part(2)));
  expect(session.result.current.sessionFiled).toHaveLength(0);
  session.result.current.useMemoriesRef.current = false;
  await act(async () => session.result.current.sendIngest("No memory"));
  act(() => chat.onData(part(3)));
  expect(session.result.current.filed).toBeNull();
  session.result.current.useMemoriesRef.current = true;
  await act(async () => session.result.current.sendIngest("With memory"));
  act(() => chat.onData(part(4)));
  expect(session.result.current.filed?.revision).toBe(4);
  act(() => chat.onFinish());
  act(() => chat.onData(part(5)));
  expect(session.result.current.filed?.revision).toBe(4);
  expect(archive).not.toHaveBeenCalled();
});

test("a failed archive never reports success and invalidates the unverified receipt", async () => {
  const session = renderHook(useSession);
  await act(async () => session.result.current.sendIngest("Synthetic note"));
  act(() => chat.onData(part(2)));
  archive.mockRejectedValueOnce(new Error("Network error"));
  await act(async () => {
    expect(await session.result.current.forgetFiled("fictional-note", 2)).toBe(false);
  });
  expect(session.result.current.filed).toBeNull();
  expect(session.result.current.sessionFiled).toHaveLength(0);
});
