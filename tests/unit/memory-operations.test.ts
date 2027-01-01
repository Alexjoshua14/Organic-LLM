import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { SearchResult } from "mem0ai/oss";

import type { RateLimitResult } from "@/lib/rate-limit/memory";
import type { Result } from "@/types";
import { createMockClerkUser } from "../helpers/mock-auth";

// Prevent server-only from throwing when store or its dependents are resolved
mock.module("server-only", () => ({}));

const mockAuth = mock(async () => createMockClerkUser());
const mockGetSupabaseUserId = mock(
  async (): Promise<Result<string>> => ({
    data: "sb_test_user",
    error: null,
  })
);

const mockCheckMemorySearchLimit = mock(async () => ({ success: true }));
const mockCheckMemoryListLimit = mock(async () => ({ success: true }));
const mockCheckMemoryDeleteLimit = mock(async () => ({ success: true }));
const mockCheckMemoryWipeLimit = mock(async () => ({ success: true }));
const mockCheckMemoryAddLimit = mock(async () => ({ success: true }));

const mockSearchMemories = mock(
  async (): Promise<SearchResult> => ({
    results: [],
    relations: [],
  })
);
const mockGetAllMemories = mock(async () => ({
  results: [{ id: "mem_1", memory: "test", metadata: {} }],
  relations: [],
}));
const mockDeleteMemory = mock(async () => true);
const mockWipeMemory = mock(async () => true);
const mockAddLatestMessagesToMemory = mock(
  async (): Promise<SearchResult> => ({
    results: [],
    relations: [],
  })
);
const mockAddMemory = mock(
  async (): Promise<SearchResult> => ({
    results: [],
    relations: [],
  })
);

const mockGetArchiveTarget = mock(async (_id: string): Promise<unknown> => null);
const mockGetMemoryById = mock(async (_id: string): Promise<unknown> => null);

mock.module("@clerk/nextjs/server", () => ({ auth: mockAuth }));
mock.module("@/data/supabase/profiles", () => ({
  getSupabaseUserId: mockGetSupabaseUserId,
}));
mock.module("@/lib/rate-limit/memory", () => ({
  checkMemorySearchLimit: mockCheckMemorySearchLimit,
  checkMemoryListLimit: mockCheckMemoryListLimit,
  checkMemoryDeleteLimit: mockCheckMemoryDeleteLimit,
  checkMemoryWipeLimit: mockCheckMemoryWipeLimit,
  checkMemoryAddLimit: mockCheckMemoryAddLimit,
}));
mock.module("@/lib/memory/store", () => ({
  searchMemories: mockSearchMemories,
  getAllMemories: mockGetAllMemories,
  archiveMemory: mockDeleteMemory,
  archiveAllMemories: mockWipeMemory,
  addLatestMessagesToMemory: mockAddLatestMessagesToMemory,
  addMemory: mockAddMemory,
  getMemoryById: mockGetMemoryById,
  getArchiveTarget: mockGetArchiveTarget,
}));

describe("Memory operations (secure client–store)", () => {
  let operations: typeof import("@/lib/memory/operations");

  beforeEach(async () => {
    operations = await import("@/lib/memory/operations");
    mockAuth.mockClear();
    mockGetSupabaseUserId.mockClear();
    mockCheckMemorySearchLimit.mockClear();
    mockCheckMemoryListLimit.mockClear();
    mockCheckMemoryDeleteLimit.mockClear();
    mockCheckMemoryWipeLimit.mockClear();
    mockCheckMemoryAddLimit.mockClear();
    mockSearchMemories.mockClear();
    mockGetAllMemories.mockClear();
    mockGetMemoryById.mockReset();
    mockGetArchiveTarget
      .mockReset()
      .mockResolvedValue({ id: "mem_1", userId: "sb_test_user", revision: 3 });
    mockDeleteMemory.mockClear();
    mockDeleteMemory.mockResolvedValue(true);
    mockSearchMemories.mockResolvedValue({ results: [], relations: [] });
    mockWipeMemory.mockClear();
    mockAddLatestMessagesToMemory.mockClear();
    mockAddMemory.mockClear();

    mockAuth.mockResolvedValue(createMockClerkUser());
    mockGetSupabaseUserId.mockResolvedValue({
      data: "sb_test_user",
      error: null,
    });
    mockCheckMemorySearchLimit.mockResolvedValue({ success: true });
    mockCheckMemoryListLimit.mockResolvedValue({ success: true });
    mockCheckMemoryDeleteLimit.mockResolvedValue({ success: true });
    mockCheckMemoryWipeLimit.mockResolvedValue({ success: true });
    mockCheckMemoryAddLimit.mockResolvedValue({ success: true });
    mockGetAllMemories.mockResolvedValue({
      results: [{ id: "mem_1", memory: "test", metadata: {} }],
      relations: [],
    });
    mockAddLatestMessagesToMemory.mockResolvedValue({
      results: [],
      relations: [],
    });
    mockAddMemory.mockResolvedValue({
      results: [],
      relations: [],
    });
  });

  test("unauthenticated access returns auth failure", async () => {
    mockAuth.mockResolvedValue({ userId: null });

    const [search, getCurrent, getBySearch, deleteMem, wipe] = await Promise.all([
      operations.searchMemoriesServer("q"),
      operations.getCurrentUserMemories(),
      operations.getCurrentUserMemoriesBySearch("q"),
      operations.deleteMemoryForCurrentUser("mem_1"),
      operations.wipeMemoryForCurrentUser(),
    ]);

    expect(search.error).toBe("Not signed in");
    expect(getCurrent.error).toBe("Not signed in");
    expect(getBySearch.error).toBe("Not signed in");
    expect(deleteMem.error).toBe("Not signed in");
    expect(wipe.error).toBe("Not signed in");

    expect(mockGetSupabaseUserId.mock.calls.length).toBe(0);
    expect(mockGetAllMemories.mock.calls.length).toBe(0);
    expect(mockDeleteMemory.mock.calls.length).toBe(0);
    expect(mockWipeMemory.mock.calls.length).toBe(0);
  });

  test("user not found in Supabase returns error", async () => {
    mockGetSupabaseUserId.mockResolvedValueOnce({
      data: null,
      error: new Error("not found"),
    });

    const result = await operations.getCurrentUserMemories();

    expect(result.error).toBe("User profile not found");
    expect(mockGetAllMemories.mock.calls.length).toBe(0);
  });

  test("cross-user archive is denied even when the vector service returns another owner", async () => {
    mockGetArchiveTarget.mockResolvedValueOnce({ id: "mem_other_user", userId: "other" });

    const result = await operations.deleteMemoryForCurrentUser("mem_other_user");

    expect(result.error).toBe("Memory not found");
    expect(mockDeleteMemory.mock.calls.length).toBe(0);
  });

  test("Undo cannot archive a corrected memory using an earlier receipt", async () => {
    const result = await operations.deleteMemoryForCurrentUser("mem_1", 2);
    expect(result.error).toContain("changed");
    expect(mockDeleteMemory).not.toHaveBeenCalled();
  });

  test("an import can only undo its own original revision", async () => {
    const target = { id: "mem_1", userId: "owner", dmzEntryId: "import", revision: 1 };
    for (const fields of [
      { revision: 2 },
      { dmzEntryId: undefined },
      { dmzEntryId: "other" },
      { revision: undefined },
    ]) {
      mockGetArchiveTarget.mockResolvedValueOnce({ ...target, ...fields });
      expect(
        (await operations.archiveMemoryForUser("owner", "mem_1", 1, "import")).error
      ).toContain("changed");
    }
    expect(mockDeleteMemory).not.toHaveBeenCalled();
    mockGetArchiveTarget.mockResolvedValueOnce(target);
    expect((await operations.archiveMemoryForUser("owner", "mem_1", 1, "import")).data).toBe(true);
    expect(mockDeleteMemory).toHaveBeenCalledWith("mem_1", "owner", 1);
  });

  test("current-user archive succeeds when memory belongs to user", async () => {
    const result = await operations.deleteMemoryForCurrentUser("mem_1");

    expect(result.error).toBeNull();
    expect(result.data).toBe(true);
    expect(mockDeleteMemory.mock.calls.length).toBe(1);
    expect((mockDeleteMemory.mock.calls[0] as string[])[0]).toBe("mem_1");
  });

  test("legacy wipe archives the owner's active items", async () => {
    const result = await operations.wipeMemoryForCurrentUser();

    expect(result.error).toBeNull();
    expect(result.data).toBe(true);
    expect(mockWipeMemory.mock.calls.length).toBe(1);
    expect((mockWipeMemory.mock.calls[0] as string[])[0]).toBe("sb_test_user");
  });

  test("rate-limit exceeded returns structured error", async () => {
    mockCheckMemoryListLimit.mockResolvedValueOnce({
      success: false,
      error: "Too many list requests",
    } as RateLimitResult);

    const result = await operations.getCurrentUserMemories();

    expect(result.error).toContain("Too many");
    expect(mockGetAllMemories.mock.calls.length).toBe(0);
  });

  test("searchMemoriesServer success path", async () => {
    mockSearchMemories.mockResolvedValueOnce({
      results: [{ id: "m1", memory: "found", metadata: {} }],
      relations: [],
    });

    const result = await operations.searchMemoriesServer("query");

    expect(result.error).toBeNull();
    expect(result.data?.results).toHaveLength(1);
    expect(mockSearchMemories.mock.calls.length).toBe(1);
    const searchCall = mockSearchMemories.mock.calls[0] as unknown as [string, string, undefined];
    expect(searchCall[0]).toBe("query");
    expect(searchCall[1]).toBe("sb_test_user");
    expect(searchCall[2]).toBe(undefined);
  });

  test("getCurrentUserMemories success path", async () => {
    const result = await operations.getCurrentUserMemories();

    expect(result.error).toBeNull();
    expect(result.data?.results).toHaveLength(1);
    expect(mockGetAllMemories.mock.calls.length).toBe(1);
    expect((mockGetAllMemories.mock.calls[0] as string[])[0]).toBe("sb_test_user");
  });

  test("the search page receives validated text, dates, scores, and updated results for the resolved user", async () => {
    const first = {
      id: "first",
      memory: "Green tea",
      createdAt: "2026-09-01T00:00:00Z",
      score: 0.9,
    };
    const second = {
      id: "second",
      memory: "Black coffee",
      createdAt: "2026-09-24T00:00:00Z",
      score: 0.8,
    };

    mockSearchMemories.mockResolvedValueOnce({ results: [first], relations: [] });
    expect((await operations.getCurrentUserMemoriesBySearch("tea", 100)).data?.results).toEqual([
      first,
    ]);
    mockSearchMemories.mockResolvedValueOnce({ results: [second], relations: [] });
    expect((await operations.getCurrentUserMemoriesBySearch("coffee", 100)).data?.results).toEqual([
      second,
    ]);
    expect(mockSearchMemories).toHaveBeenNthCalledWith(1, "tea", "sb_test_user", { limit: 100 });
    expect(mockSearchMemories).toHaveBeenNthCalledWith(2, "coffee", "sb_test_user", { limit: 100 });
    expect(mockCheckMemorySearchLimit).toHaveBeenCalledTimes(2);
    expect(mockCheckMemorySearchLimit).toHaveBeenCalledWith("sb_test_user");
  });

  test.each([
    [9999, 100],
    [-3, 1],
    [0, 5],
    [2.8, 2],
  ])("search page bounds limit %s to %s", async (requested, expected) => {
    await operations.getCurrentUserMemoriesBySearch("query", requested);
    expect(mockSearchMemories).toHaveBeenCalledWith("query", "sb_test_user", { limit: expected });
  });

  test("rate-limited page searches never call the vector store", async () => {
    mockCheckMemorySearchLimit.mockResolvedValueOnce({
      success: false,
      error: "Too many search requests",
    } as RateLimitResult);

    expect(await operations.getCurrentUserMemoriesBySearch("tea", 100)).toEqual({
      data: null,
      error: "Too many search requests",
    });
    expect(mockSearchMemories).not.toHaveBeenCalled();
  });

  test("page search rejects oversized queries and malformed store results", async () => {
    expect((await operations.getCurrentUserMemoriesBySearch("x".repeat(2001), 100)).error).toBe(
      "Invalid or too long query"
    );
    expect(mockSearchMemories).not.toHaveBeenCalled();
    mockSearchMemories.mockResolvedValueOnce({
      results: [{ id: "invalid", memory: 7 } as never],
      relations: [],
    });
    expect(await operations.getCurrentUserMemoriesBySearch("tea", 100)).toEqual({
      data: null,
      error: "Invalid memory response",
    });
  });

  test("failed searches recover on the next request", async () => {
    mockSearchMemories.mockRejectedValueOnce(
      new Error("Search unavailable on private.example.invalid")
    );
    expect((await operations.getCurrentUserMemoriesBySearch("tea", 100)).error).toBe(
      "Memory isn't available on this instance. Try again later."
    );
    expect((await operations.getCurrentUserMemoriesBySearch("tea", 100)).data?.results).toEqual([]);
  });

  test("delete limits are enforced before reading ownership or deleting", async () => {
    mockCheckMemoryDeleteLimit.mockResolvedValueOnce({
      success: false,
      error: "Too many delete requests",
    } as RateLimitResult);
    expect((await operations.deleteMemoryForCurrentUser("mem_1")).error).toBe(
      "Too many delete requests"
    );
    expect(mockGetAllMemories).not.toHaveBeenCalled();
    expect(mockDeleteMemory).not.toHaveBeenCalled();
  });

  test("archive validates ownership and passes the exact revision", async () => {
    mockDeleteMemory.mockResolvedValueOnce(false);
    expect(await operations.deleteMemoryForCurrentUser(" mem_1 ")).toEqual({
      data: false,
      error: null,
    });
    expect(mockCheckMemoryDeleteLimit).toHaveBeenCalledWith("sb_test_user");
    expect(mockGetAllMemories).not.toHaveBeenCalled();
    expect(mockGetArchiveTarget).toHaveBeenCalledWith("mem_1", "sb_test_user");
    expect(mockGetMemoryById).not.toHaveBeenCalled();
    expect(mockDeleteMemory).toHaveBeenCalledWith("mem_1", "sb_test_user", 3);
  });

  test("invalid query returns validation error", async () => {
    const result = await operations.searchMemoriesServer("x".repeat(2001));

    expect(result.error).toContain("Invalid or too long");
    expect(mockSearchMemories.mock.calls.length).toBe(0);
  });

  test("invalid memoryId returns validation error", async () => {
    const result = await operations.deleteMemoryForCurrentUser("");

    expect(result.error).toContain("Invalid");
    expect(mockGetAllMemories.mock.calls.length).toBe(0);
  });

  test("searchMemoriesForUser success path applies rate limit and returns validated result", async () => {
    mockSearchMemories.mockResolvedValueOnce({
      results: [{ id: "m1", memory: "found", metadata: {} }],
      relations: [],
    });

    const result = await operations.searchMemoriesForUser("sb_test_user", "query", { limit: 5 });

    expect(result.error).toBeNull();
    expect(result.data?.results).toHaveLength(1);
    expect(mockCheckMemorySearchLimit.mock.calls.length).toBe(1);
    expect(mockSearchMemories.mock.calls.length).toBe(1);
    const call = mockSearchMemories.mock.calls[0] as unknown as [string, string, { limit: number }];
    expect(call[0]).toBe("query");
    expect(call[1]).toBe("sb_test_user");
    expect(call[2]?.limit).toBe(5);
  });

  test("searchMemoriesForUser skips rate limit and store for an empty query", async () => {
    const result = await operations.searchMemoriesForUser("sb_test_user", "   ");

    expect(result.error).toBeNull();
    expect(result.data?.results).toEqual([]);
    expect(mockCheckMemorySearchLimit.mock.calls.length).toBe(0);
    expect(mockSearchMemories.mock.calls.length).toBe(0);
  });

  test("searchMemoriesForUser returns error when rate limit exceeded", async () => {
    mockCheckMemorySearchLimit.mockResolvedValueOnce({
      success: false,
      error: "Too many search requests",
    } as RateLimitResult);

    const result = await operations.searchMemoriesForUser("sb_test_user", "q");

    expect(result.error).toContain("Too many");
    expect(mockSearchMemories.mock.calls.length).toBe(0);
  });

  test("searchMemoriesForUser returns error for empty userId", async () => {
    const result = await operations.searchMemoriesForUser("", "q");

    expect(result.error).toBe("User ID is required");
    expect(mockSearchMemories.mock.calls.length).toBe(0);
  });

  test("searchMemoriesForUser returns error for invalid schema from store", async () => {
    mockSearchMemories.mockResolvedValueOnce({
      results: [{ id: "m1", memory: 123 } as any], // invalid: memory must be string
      relations: [],
    });

    const result = await operations.searchMemoriesForUser("sb_test_user", "q");

    expect(result.error).toBe("Invalid memory response");
  });

  test("addLatestMessagesToMemoryForUser success path applies rate limit and returns validated result", async () => {
    mockAddLatestMessagesToMemory.mockResolvedValueOnce({
      results: [{ id: "m1", memory: "stored", metadata: {} }],
      relations: [],
    });

    const messages = [
      { id: "u1", role: "user" as const, parts: [{ type: "text" as const, text: "hi" }] },
      { id: "a1", role: "assistant" as const, parts: [{ type: "text" as const, text: "hello" }] },
    ];
    const result = await operations.addLatestMessagesToMemoryForUser(
      "sb_test_user",
      messages as any,
      "chat_1"
    );

    expect(result.error).toBeNull();
    expect(result.data?.results).toHaveLength(1);
    expect(mockCheckMemoryAddLimit.mock.calls.length).toBe(1);
    expect(mockAddLatestMessagesToMemory.mock.calls.length).toBe(1);
  });

  test("addLatestMessagesToMemoryForUser returns error when rate limit exceeded", async () => {
    mockCheckMemoryAddLimit.mockResolvedValueOnce({
      success: false,
      error: "Too many memory add requests",
    } as RateLimitResult);

    const messages = [
      { id: "u1", role: "user" as const, parts: [{ type: "text" as const, text: "hi" }] },
    ];
    const result = await operations.addLatestMessagesToMemoryForUser(
      "sb_test_user",
      messages as any
    );

    expect(result.error).toContain("Too many");
    expect(mockAddLatestMessagesToMemory.mock.calls.length).toBe(0);
  });

  test("addLatestMessagesToMemoryForUser returns error for empty userId", async () => {
    const result = await operations.addLatestMessagesToMemoryForUser("", [
      { id: "u1", role: "user", parts: [] },
    ] as any);

    expect(result.error).toBe("User ID is required");
    expect(mockAddLatestMessagesToMemory.mock.calls.length).toBe(0);
  });

  describe("addMemoryForUser verbatim read-back", () => {
    const add = () =>
      operations.addMemoryForUser("sb_test_user", {
        messages: [{ role: "user", content: "Prefers tea" }],
        metadata: { source: "delphi" },
        infer: false,
        verifyVerbatim: true,
      });

    beforeEach(() => {
      process.env.REDACT_PII_IN_MEMORY = "false";
      delete process.env.WRITE_RECEIPTS_DISABLED;
      mockGetMemoryById.mockReset();
      mockAddMemory.mockResolvedValue({
        results: [{ id: "mem_new", memory: "Prefers tea" }],
        relations: [],
      });
    });

    test("reads back only the new id, never the account list", async () => {
      mockGetMemoryById.mockResolvedValue({
        id: "mem_new",
        memory: "Prefers tea",
        createdAt: "2026-12-17T00:00:00.000Z",
        userId: "sb_test_user",
      });
      const result = await add();

      expect(result.receipt).toMatchObject({ status: "verified", id: "mem_new" });
      expect(mockGetMemoryById).toHaveBeenCalledWith("mem_new", "sb_test_user");
      expect(mockGetAllMemories).not.toHaveBeenCalled();
    });

    test.each([
      ["another owner", { userId: "sb_other" }],
      ["no owner", {}],
      ["owner only in metadata", { metadata: { userId: "sb_test_user" } }],
    ])("%s reads as missing without revealing the record", async (_label, extra) => {
      mockGetMemoryById.mockResolvedValue({ id: "mem_new", memory: "secret", ...extra });
      const result = await add();

      expect(result.receipt).toMatchObject({ status: "pending", reason: "missing" });
      expect(JSON.stringify(result.receipt)).not.toContain("secret");
      expect(JSON.stringify(result.receipt)).not.toContain("sb_other");
    });

    test("a store failure stays pending", async () => {
      mockGetMemoryById.mockRejectedValue(new Error("decrypt failed"));

      expect((await add()).receipt).toMatchObject({ status: "pending", reason: "unavailable" });
    });

    test("a rate-limited write never reads back", async () => {
      mockCheckMemoryAddLimit.mockResolvedValueOnce({
        success: false,
        error: "Too many memory add requests",
      } as RateLimitResult);
      const result = await add();

      expect(result.error).toContain("Too many");
      expect(mockAddMemory).not.toHaveBeenCalled();
      expect(mockGetMemoryById).not.toHaveBeenCalled();
    });

    test("refuses verification for inferred or multi-message writes", async () => {
      const result = await operations.addMemoryForUser("sb_test_user", {
        messages: [{ role: "user", content: "Prefers tea" }],
        metadata: { source: "delphi" },
        verifyVerbatim: true,
      });

      expect(result.error).toBe("Verification requires one verbatim message");
      expect(mockAddMemory).not.toHaveBeenCalled();
    });
  });
});
