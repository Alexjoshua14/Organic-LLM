import { afterAll, beforeEach, expect, mock, test } from "bun:test";

const authority = { ...(await import("@/lib/memory/lifecycle/authority")) };
const operations = { ...(await import("@/lib/memory/operations")) };
const current = mock(async () => true);
const lookup = mock(async () => ({
  data: { results: [{ memory: "fictional saved text", createdAt: null }] },
  error: null,
}));
const add = mock(async () => ({ error: null }));
mock.module("@/lib/memory/lifecycle/authority", () => ({
  ...authority,
  memoryStillCurrent: current,
}));
mock.module("@/lib/memory/operations", () => ({
  ...operations,
  addMemoryForUser: add,
  searchMemoriesForUser: lookup,
}));
const { recallStageMemories, rememberStageCaptures } = await import("@/lib/stage/memory");
const owner = "fictional-owner";
const captures = [{ collectionId: null, collection: "Ideas", text: "A solar greenhouse" }];
const requestId = crypto.randomUUID();

afterAll(() => {
  mock.module("@/lib/memory/lifecycle/authority", () => authority);
  mock.module("@/lib/memory/operations", () => operations);
});
beforeEach(() => {
  current.mockClear();
  lookup.mockClear();
  add.mockClear();
});

test("a revoked permit suppresses both a lookup and a delayed capture before work starts", async () => {
  current.mockResolvedValueOnce(false).mockResolvedValueOnce(false);
  expect(await recallStageMemories(owner, "greenhouse", 7)).toBeNull();
  await rememberStageCaptures(owner, captures, 7, requestId);
  expect(lookup).not.toHaveBeenCalled();
  expect(add).not.toHaveBeenCalled();
  expect(current).toHaveBeenCalledWith(owner, { generation: 7 });
});

test("a correction, archive or consent change racing retrieval discards the result", async () => {
  current.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  expect(await recallStageMemories(owner, "greenhouse", 7)).toBeNull();
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(current).toHaveBeenCalledTimes(2);
});

test("a current capture preserves its originating request and its inferred provenance", async () => {
  await rememberStageCaptures(owner, captures, 7, requestId);
  expect(add).toHaveBeenCalledWith(
    owner,
    expect.objectContaining({
      metadata: { source: "stage", kind: "capture" },
      generation: 7,
      sourceMessageId: requestId,
      infer: true,
    })
  );
  expect(await recallStageMemories(owner, "greenhouse", 7)).toEqual([
    { text: "fictional saved text", at: null },
  ]);
});
