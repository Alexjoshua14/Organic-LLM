import type { UIMessage } from "ai";

import { afterEach, describe, expect, spyOn, test } from "bun:test";

import * as chatData from "@/data/supabase/chat";
import { createGetMoreMessagesTool } from "@/lib/llm/llm-tool-kit";

/** Synthetic thread m1..m10, oldest first. */
const THREAD: UIMessage[] = Array.from({ length: 10 }, (_, index) => ({
  id: `m${index + 1}`,
  role: index % 2 === 0 ? "user" : "assistant",
  parts: [{ type: "text", text: `turn ${index + 1}` }],
}));

const spies: Array<{ mockRestore: () => void }> = [];

function stubThread() {
  spies.push(
    spyOn(chatData, "getNMessages").mockImplementation(async (_chatId, limit) => ({
      data: THREAD.slice(-(limit ?? THREAD.length)),
      error: null,
    })),
    spyOn(chatData, "getMessageCount").mockResolvedValue({ data: THREAD.length, error: null })
  );
}

async function fetchOlder(contextIds: string[] | undefined, limit: number) {
  const tool = createGetMoreMessagesTool("synthetic-thread", 4, contextIds);
  const result = (await tool.execute!({ limit }, { toolCallId: "t", messages: [] })) as {
    messages: string;
  };

  return result.messages;
}

describe("get_more_chat_history with pinned context", () => {
  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });

  test("an old pin in context does not skip the newest omitted turn", async () => {
    stubThread();
    // Context: pinned m2 plus the recent block m8..m10. m7 is the newest omitted turn.
    const page = await fetchOlder(["m2", "m8", "m9", "m10"], 2);

    expect(page).toContain("turn 7");
    expect(page).toContain("turn 6");
    expect(page).not.toContain("turn 2");
    expect(page).not.toContain("turn 8");
  });

  test("without ids it keeps the contiguous-block behaviour", async () => {
    stubThread();
    const page = await fetchOlder(undefined, 2);

    expect(page).toContain("turn 5");
    expect(page).toContain("turn 6");
    expect(page).not.toContain("turn 7");
  });
});
