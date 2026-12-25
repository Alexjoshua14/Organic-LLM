import { expect, test } from "bun:test";
import { buildStrataPageDefaults } from "@/lib/schemas/strata";
import { createStrataSaveQueue, type StrataChanges } from "@/lib/strata/save-queue";
import { acceptStrataRevision } from "@/lib/strata/revision";

function document(count: number) {
  const data = buildStrataPageDefaults("test-page", "Page", "owner");
  data.page.revision = 5;
  data.sections.raw_text.content = Array.from({ length: count }, (_, i) => `Note ${i}`).join("\n");
  return data;
}

test("a stale seven-source editor never replaces nine saved sources, even on retry", async () => {
  let revision = 5;
  let text = "";
  let requests = 0;
  const writes = {
    device: async () => {},
    cloud: async (changes: StrataChanges) => {
      requests++;
      if (changes.baseRevision !== revision) return { conflict: true, revision };
      text = changes.sections[0]!.content;
      return { conflict: false, revision: ++revision };
    },
  };
  const fresh = createStrataSaveQueue(document(7), false, writes);
  const stale = createStrataSaveQueue(document(7), false, writes);
  fresh.setDocument(document(9));
  await fresh.sync();
  stale.setDocument(document(7));
  await expect(stale.sync()).rejects.toThrow("conflict");
  await expect(stale.sync()).rejects.toThrow();
  expect(requests).toBe(2);
  expect(text).toBe(document(9).sections.raw_text.content);
  expect(stale.current.sections.raw_text.content).toBe(document(7).sections.raw_text.content);
  expect(stale.cloudPending).toBe(true);
});
test("a retry retains the same write ID and never rebases missing revisions", async () => {
  const calls: StrataChanges[] = [];
  const writes = {
    device: async () => {},
    cloud: async (c: StrataChanges) => {
      calls.push(c);
      if (calls.length === 1) throw new Error("lost response");
      return { revision: 6, conflict: false };
    },
  };
  const queue = createStrataSaveQueue(document(7), false, writes);
  queue.setDocument(document(9));
  await expect(queue.sync()).rejects.toThrow();
  await queue.sync();
  expect(calls[0]?.writeId).toBeTruthy();
  expect(calls[0]).toEqual(calls[1]);
  const legacy = document(7);
  delete legacy.page.revision;
  const old = createStrataSaveQueue(legacy, true, writes);
  old.setLocalOnly(false);
  await expect(old.sync()).rejects.toThrow();
  expect(calls.length).toBe(2);
});
test("reads cannot regress within an owner and page", () => {
  const { page } = document(9);
  expect(acceptStrataRevision(page, 9)).toBe(true);
  expect(acceptStrataRevision(page, 7)).toBe(false);
  expect(acceptStrataRevision({ ...page, owner_id: "other" }, 7)).toBe(true);
  expect(acceptStrataRevision(page, 9)).toBe(true);
});
