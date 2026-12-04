import type { UIMessage } from "ai";

import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

import * as chatAdmin from "@/data/supabase/chat-admin";
import { mockModulePreservingReal } from "@/tests/helpers/module-mock";

const getMessageWithAdmin = mock(
  async (_p: { chatId: string; messageId: string; ownerId: string }): Promise<UIMessage | null> =>
    null
);
const updateMessageWithAdmin = mock(async (_p: { message: UIMessage }) => ({
  ok: true,
  error: null,
}));
const restore = mockModulePreservingReal("@/data/supabase/chat-admin", chatAdmin, {
  getMessageWithAdmin,
  updateMessageWithAdmin,
} as never);

afterAll(restore);

const { persistDissectionTitle } = await import("@/lib/dissection/title-server");
const { storedDissectionTitle } = await import("@/lib/dissection/title");

const reply = (body: string, extra: UIMessage["parts"] = []): UIMessage => ({
  id: "a1",
  role: "assistant",
  parts: [{ type: "text", text: body }, ...extra],
});
const args = (message: UIMessage) => ({
  chatId: "t1",
  ownerId: "o1",
  message,
  route: "/test",
});

beforeEach(() => {
  getMessageWithAdmin.mockClear();
  updateMessageWithAdmin.mockClear();
});

describe("persisting the dissection title", () => {
  test("a one-line reply stores itself as the title, merged into the latest stored copy", async () => {
    const latest = reply("Yes, ship it.", [
      { type: "data-context-budget", id: "context-budget", data: { segments: [] } } as never,
    ]);

    getMessageWithAdmin.mockImplementation(async () => latest);
    const title = await persistDissectionTitle(args(reply("Yes, ship it.")));

    expect(title).toEqual({ title: "Yes, ship it.", source: "verbatim" });
    const written = updateMessageWithAdmin.mock.calls[0]?.[0].message;

    expect(written && storedDissectionTitle(written)).toEqual({
      title: "Yes, ship it.",
      source: "verbatim",
    });
    // The latest copy's other parts survive the write.
    expect(written?.parts.some((p) => p.type === "data-context-budget")).toBe(true);
  });

  test("a reply deleted meanwhile is not recreated", async () => {
    getMessageWithAdmin.mockImplementation(async () => null);
    await persistDissectionTitle(args(reply("Short one.")));
    expect(updateMessageWithAdmin).not.toHaveBeenCalled();
  });

  test("a title already stored is kept and never regenerated", async () => {
    const titled = reply("Short one.", [
      { type: "data-dissection", id: "dissection", data: { title: "Kept", source: "model" } } as never,
    ]);

    expect(await persistDissectionTitle(args(titled))).toEqual({ title: "Kept", source: "model" });
    expect(getMessageWithAdmin).not.toHaveBeenCalled();
    getMessageWithAdmin.mockImplementation(async () => titled);
    expect(await persistDissectionTitle(args(reply("Short one.")))).toEqual({
      title: "Kept",
      source: "model",
    });
    expect(updateMessageWithAdmin).not.toHaveBeenCalled();
  });
});
