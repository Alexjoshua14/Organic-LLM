import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { claimArcadiaCompaction } from "@/lib/chat/arcadia-compaction-lock";
import { saveArcadiaSummary } from "@/lib/chat/save-arcadia-summary";
import { decryptFromStorage, isEncryptedPayload } from "@/lib/crypto/message-encryption";
import * as supabase from "@/lib/supabase/server";

type Row = Record<string, unknown>;
const threadId = "synthetic-thread";
const ownerId = "synthetic-owner";
const draft = {
  ownerId,
  summaryText: "Keep the telescope calibration.",
  summaryTokens: 7,
  lastMessageId: "m12",
};

// Match filters at write time, not at read time. Each update gets its own
// database-generated stamp, including transitions from running to running.
function fakeDatabase() {
  let revision = 0;
  const state = {
    row: null as Row | null,
    thread: { id: threadId, owner_id: ownerId } as Row,
    denied: false,
    failMirror: false,
    mirrorWrites: 0,
  };
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    let patch: Row | undefined;
    let insert = false;
    const run = () => {
      const isSummary = table === "thread_summaries";
      let row = isSummary ? state.row : state.thread;

      if (state.denied) return { error: { code: "42501" }, data: null };
      if (insert && row) return { error: { code: "23505" }, data: null };
      if (insert) row = state.row = {};
      if (!row || !filters.every(([key, value]) => row?.[key] === value)) {
        return { data: null, error: null };
      }
      if (patch) {
        if (!isSummary) {
          state.mirrorWrites++;
          if (state.failMirror) return { error: { message: draft.summaryText }, data: null };
        }
        Object.assign(row, patch);
        if (isSummary) row.updated_at = new Date(Date.now() + ++revision).toISOString();
      }

      return { data: { last_summarized_message_id: null, ...row }, error: null };
    };
    const query = {
      select() {
        return query;
      },
      eq(key: string, value: unknown) {
        filters.push([key, value]);
        return query;
      },
      update(value: Row) {
        patch = value;
        return query;
      },
      insert(value: Row) {
        patch = value;
        insert = true;
        return query;
      },
      single: run,
      maybeSingle: run,
      then(resolve: (result: ReturnType<typeof run>) => void) {
        resolve(run());
      },
    };

    return query;
  };

  const spy = spyOn(supabase, "supabaseServer").mockResolvedValue({ from } as never);

  return { state, restore: () => spy.mockRestore() };
}

async function acquire() {
  const claim = await claimArcadiaCompaction(threadId);

  if (!claim.ok) throw new Error("Expected a successful lease");

  return claim;
}

describe("Arcadia compaction lease and encrypted mirrors", () => {
  let db: ReturnType<typeof fakeDatabase>;
  const originalSecret = process.env.ORGANIC_LLM_ROOT_SECRET;

  beforeEach(() => {
    process.env.ORGANIC_LLM_ROOT_SECRET ??= "test-root-secret";
    db = fakeDatabase();
  });
  afterEach(() => {
    db.restore();
    if (originalSecret === undefined) delete process.env.ORGANIC_LLM_ROOT_SECRET;
  });

  test("first insert and later conditional claim each admit one concurrent caller", async () => {
    for (let i = 0; i < 2; i++) {
      const results = await Promise.all([
        claimArcadiaCompaction(threadId),
        claimArcadiaCompaction(threadId),
      ]);
      const winner = results.find((result) => result.ok);

      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results).toContainEqual({ ok: false, reason: "busy" });
      expect(db.state.row).toMatchObject({
        status: "running",
        summary_text: "",
        summary_tokens: 0,
      });
      if (winner?.ok) await winner.release();
      expect(db.state.row?.status).toBe("idle");
    }
  });

  test("an expired lease cannot overwrite or unlock the new worker", async () => {
    const stale = await acquire();

    // Simulate the passage of time without changing global timers.
    const future = spyOn(Date, "now").mockReturnValue(Date.now() + 11 * 60_000);
    const fresh = await acquire().finally(() => future.mockRestore());

    expect(await saveArcadiaSummary({ claim: stale, ...draft })).toBe("failed");
    expect(db.state.mirrorWrites).toBe(0);
    await stale.release();
    expect(db.state.row?.status).toBe("running");
    expect(await saveArcadiaSummary({ claim: fresh, ...draft })).toBe("saved");
    await fresh.release();
    expect(db.state.row?.status).toBe("idle");
    expect(await saveArcadiaSummary({ claim: fresh, ...draft })).toBe("failed");
  });

  test("a missing database or invalid clock never admits chargeable work", async () => {
    db.state.denied = true;
    expect(await claimArcadiaCompaction(threadId)).toEqual({ ok: false, reason: "unavailable" });
    db.state.denied = false;
    db.state.row = { thread_id: threadId, updated_at: "invalid", status: "running" };
    expect(await claimArcadiaCompaction(threadId)).toEqual({ ok: false, reason: "unavailable" });
  });

  test("summary and preview authenticate only with their own owner, thread and field", async () => {
    const claim = await acquire();

    expect(await saveArcadiaSummary({ claim, ...draft })).toBe("saved");
    await claim.release();

    const primary = String(db.state.row?.summary_text);
    const preview = String(db.state.thread.conversation_summary);
    const primaryContext = {
      userId: ownerId,
      threadId,
      fieldName: "thread_summaries.summary_text",
    } as const;
    const previewContext = {
      userId: ownerId,
      threadId,
      fieldName: "threads.conversation_summary",
    } as const;

    expect(isEncryptedPayload(primary)).toBe(true);
    expect(isEncryptedPayload(preview)).toBe(true);
    expect(decryptFromStorage(primary, primaryContext)).toBe(draft.summaryText);
    expect(decryptFromStorage(preview, previewContext)).toBe(draft.summaryText);
    expect(() => decryptFromStorage(primary, previewContext)).toThrow();
    expect(() => decryptFromStorage(preview, primaryContext)).toThrow();
    expect(() => decryptFromStorage(preview, { ...previewContext, userId: "another" })).toThrow();
    expect(() => decryptFromStorage(primary, { ...primaryContext, threadId: "another" })).toThrow();
    const next = await acquire();

    expect(next.lastSummarizedMessageId).toBe(draft.lastMessageId);
    expect(next.encryptedSummary).toBe(primary);
    await next.release();
  });

  test("mirror failure preserves the committed boundary and never retries generation", async () => {
    db.state.failMirror = true;
    const claim = await acquire();

    expect(await saveArcadiaSummary({ claim, ...draft })).toBe("mirror_failed");
    await claim.release();
    expect(db.state.thread.conversation_summary).toBeUndefined();
    expect(db.state.mirrorWrites).toBe(1);
    expect(db.state.row?.last_summarized_message_id).toBe(draft.lastMessageId);
  });

  test("a changed owner cannot receive a previous owner's preview", async () => {
    const claim = await acquire();

    db.state.thread.owner_id = "replacement";
    expect(await saveArcadiaSummary({ claim, ...draft })).toBe("mirror_failed");
    expect(db.state.mirrorWrites).toBe(0);
    await claim.release();
  });
});
