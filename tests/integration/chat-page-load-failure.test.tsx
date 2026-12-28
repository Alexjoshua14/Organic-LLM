import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

const mockLoadChat = mock(async () => ({
  data: null,
  error: new Error("Thread not found"),
}));

const chatStoreStub = async () => ({ data: null, error: new Error("chat-store mocked") });

/** Re-register after other integration files (e.g. sidebar-new-chat) overwrite `@/lib/chat/chat-store`. */
function registerChatStoreMockForLoadFailure(): void {
  mock.module("@/lib/chat/chat-store", () => ({
    createChat: chatStoreStub,
    loadChat: mockLoadChat,
    readChat: chatStoreStub,
    saveChat: async () => ({ ok: false, error: new Error("chat-store mocked") }),
    saveMessage: async () => ({ ok: false, error: new Error("chat-store mocked") }),
    updateChatMessage: async () => ({ ok: false, error: new Error("chat-store mocked") }),
    deleteChatMessage: async () => ({ ok: false, error: new Error("chat-store mocked") }),
    getChats: async () => ({ data: null, error: new Error("chat-store mocked") }),
    getChat: chatStoreStub,
    getContext: async () => ({ data: null, error: "chat-store mocked" }),
    getContextAndMessagesChatPrompt: async () => ({ data: null, error: "chat-store mocked" }),
    getMessagesForChatPrompt: async () => ({ data: null, error: "chat-store mocked" }),
  }));
}

registerChatStoreMockForLoadFailure();

const mockSettings = mock(async (): Promise<null> => null);

mock.module("@/lib/core-input/server-settings", () => ({
  // ChatPage starts this alongside loadChat; keep cookies out of the failure path.
  readCoreInputInitialSettings: mockSettings,
}));

mock.module("@/data/supabase/chat", () => ({
  getNMessages: mock(async () => ({ data: [], error: null })),
  // `Chat` → `CoreInput` imports this; partial mocks must satisfy the static graph.
  deleteEmptyChat: async () => ({ ok: true, error: null }),
}));

import { ChatLoadError } from "@/app/chat/[slug]/chat-load-error";

describe("Chat page load failure", () => {
  beforeEach(() => {
    registerChatStoreMockForLoadFailure();
  });

  afterEach(() => {
    mockLoadChat.mockClear();
    mockLoadChat.mockResolvedValue({
      data: null,
      error: new Error("Thread not found"),
    });
  });

  test("a concurrent settings failure does not escape a failed thread load", async () => {
    mockSettings.mockRejectedValueOnce(new Error("Cookie unavailable"));
    const ChatPage = (await import("@/app/chat/[slug]/page")).default;
    const jsx = await ChatPage({
      params: Promise.resolve({ slug: "both-reads-failed" }),
      searchParams: Promise.resolve({}),
    });
    expect(jsx.type).toBe(ChatLoadError);
    expect(mockSettings).toHaveBeenCalled();
  });

  test("when loadChat fails, page returns ChatLoadError (non-success state)", async () => {
    const ChatPage = (await import("@/app/chat/[slug]/page")).default;
    const jsx = await ChatPage({
      params: Promise.resolve({ slug: "non-existent-thread-id" }),
      searchParams: Promise.resolve({}),
    });

    expect(jsx).toBeDefined();
    expect(jsx?.type).toBe(ChatLoadError);
    expect(mockLoadChat).toHaveBeenCalledWith("non-existent-thread-id");
  });
});
