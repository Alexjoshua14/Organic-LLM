import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as ai from "ai";
import { mockMemoryFence, initialFence } from "../helpers/memory-fence";

import * as chat from "@/data/supabase/chat";
import { runArcadiaManualCompaction } from "@/lib/api/run-arcadia-manual-compaction";
import { claimArcadiaCompaction } from "@/lib/chat/arcadia-compaction-lock";
import { saveArcadiaSummary } from "@/lib/chat/save-arcadia-summary";
import { decryptFromStorage, isEncryptedPayload } from "@/lib/crypto/message-encryption";
import { regenerateChatSummary, updateChatSummary } from "@/lib/llm/chat-helpers";
import * as metrics from "@/lib/llm/metrics";
import * as budgets from "@/lib/plans/llm-budget-hooks";
import * as supabase from "@/lib/supabase/server";

type Row = Record<string, unknown>;
const threadId = "00000000-0000-4000-8000-000000000001";
const ownerId = "synthetic-owner";
const draft = {
  fence: initialFence,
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
    thread: { id: threadId, owner_id: ownerId, feature: "arcadia" } as Row,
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
      if (table === "messages") return { data: { id: "m14" }, error: null };
      if (insert && row) return { error: { code: "23505" }, data: null };
      if (insert) {
        row = state.row = {
          id: "00000000-0000-4000-8000-000000000002",
          created_at: new Date().toISOString(),
          last_summarized_message_id: null,
          last_summarized_at: null,
          status: "idle",
        };
      }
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

      return { data: { ...row }, error: null };
    };
    const query = {
      select() {
        return query;
      },
      order() {
        return query;
      },
      limit() {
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
  let fence: ReturnType<typeof mockMemoryFence>;
  const originalSecret = process.env.ORGANIC_LLM_ROOT_SECRET;

  beforeEach(() => {
    process.env.ORGANIC_LLM_ROOT_SECRET ??= "test-root-secret";
    fence = mockMemoryFence();
    db = fakeDatabase();
  });
  afterEach(() => {
    fence.restore();
    db.restore();
    if (originalSecret === undefined) delete process.env.ORGANIC_LLM_ROOT_SECRET;
  });

  test("a generation change stops a pending summary and preview", async () => {
    const claim = await acquire();
    fence.current.mockResolvedValue(false);
    expect(await saveArcadiaSummary({ claim, ...draft })).toBe("failed");
    expect(db.state.mirrorWrites).toBe(0);
    expect(fence.stamp).not.toHaveBeenCalled();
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

  describe("Settings and Aion summary refresh", () => {
    const messages: ai.UIMessage[] = [
      { id: "m13", role: "user", parts: [{ type: "text", text: "What changed?" }] },
      { id: "m14", role: "assistant", parts: [{ type: "text", text: "The lens." }] },
    ];
    const generated = "We replaced the telescope lens.";
    const spies: Array<{ mockRestore(): void }> = [];
    const mockGeneration = () => {
      const generate = spyOn(ai, "generateText").mockResolvedValue({ text: generated } as never);

      spies.push(
        generate,
        spyOn(ai, "generateObject").mockResolvedValue({ object: { valid: true } } as never),
        spyOn(budgets, "createLlmBudgetHooks").mockReturnValue({
          prepareStep: async () => ({}),
          onStepFinish: async () => {},
        }),
        spyOn(metrics, "recordLlmCall").mockImplementation(() => {}),
        spyOn(chat, "getMessages").mockResolvedValue({ data: messages, error: null }),
        spyOn(chat, "getMessageCount").mockResolvedValue({ data: messages.length, error: null })
      );

      return generate;
    };

    afterEach(() => {
      for (const spy of spies.splice(0)) spy.mockRestore();
    });

    test("regenerating refreshes both encrypted copies without moving or creating a boundary", async () => {
      const generate = mockGeneration();

      for (const marker of [null, draft.lastMessageId]) {
        if (marker) {
          const claim = await acquire();

          expect(await saveArcadiaSummary({ claim, ...draft })).toBe("saved");
          await claim.release();
        }

        expect(await regenerateChatSummary(threadId)).toMatchObject({
          data: generated,
          error: null,
        });
        expect(db.state.row).toMatchObject({ status: "idle", last_summarized_message_id: marker });
        expect(
          decryptFromStorage(String(db.state.row?.summary_text), {
            userId: ownerId,
            threadId,
            fieldName: "thread_summaries.summary_text",
          })
        ).toBe(generated);
        expect(
          decryptFromStorage(String(db.state.thread.conversation_summary), {
            userId: ownerId,
            threadId,
            fieldName: "threads.conversation_summary",
          })
        ).toBe(generated);
      }
      expect(generate).toHaveBeenCalledTimes(2);
    });

    test("the first no-op compact leaves Aion able to refresh a summary with a null marker", async () => {
      db.state.thread.feature = "aion";
      const generate = mockGeneration();

      expect(
        await runArcadiaManualCompaction({ chatId: threadId, modelId: "synthetic" })
      ).toMatchObject({ status: "noop" });
      expect(generate).not.toHaveBeenCalled();
      expect(await updateChatSummary(threadId)).toMatchObject({ data: generated, error: null });
      expect(db.state.row).toMatchObject({ status: "idle", last_summarized_message_id: null });
      expect(generate).toHaveBeenCalledTimes(1);
    });

    test("neither regeneration nor a cadence refresh can spend or write during compaction", async () => {
      const generate = mockGeneration();
      const active = await acquire();
      const stamp = db.state.row?.updated_at;

      expect(await regenerateChatSummary(threadId)).toMatchObject({ busy: true });
      db.state.thread.feature = "aion";
      await updateChatSummary(threadId);
      expect(generate).not.toHaveBeenCalled();
      expect(db.state.row).toMatchObject({ status: "running", updated_at: stamp });
      expect(db.state.mirrorWrites).toBe(0);
      expect(await saveArcadiaSummary({ claim: active, ...draft })).toBe("saved");
      await active.release();
      expect(db.state.row?.status).toBe("idle");
    });

    test("a failed model call releases the lease without changing the previous summary", async () => {
      mockGeneration().mockRejectedValueOnce(new Error("sensitive failure detail"));
      const previous = await acquire();

      expect(await saveArcadiaSummary({ claim: previous, ...draft })).toBe("saved");
      await previous.release();
      const encrypted = db.state.row?.summary_text;
      const result = await regenerateChatSummary(threadId);

      expect(result.data).toBeNull();
      expect(result.error).toBeTruthy();
      expect(result.error).not.toContain("sensitive");
      expect(db.state.row).toMatchObject({ status: "idle", summary_text: encrypted });
      expect(db.state.mirrorWrites).toBe(1);
    });

    test("an expired regeneration cannot overwrite the new owner's preview or release its lease", async () => {
      const generate = mockGeneration();
      let replacement: Awaited<ReturnType<typeof acquire>> | undefined;

      generate.mockImplementationOnce(async () => {
        const clock = spyOn(Date, "now").mockReturnValue(Date.now() + 11 * 60_000);

        replacement = await acquire().finally(() => clock.mockRestore());
        return { text: generated } as never;
      });
      const result = await regenerateChatSummary(threadId);

      expect(result.error).toBeTruthy();
      expect(replacement).toBeDefined();
      expect(db.state.row?.status).toBe("running");
      expect(db.state.mirrorWrites).toBe(0);
      await replacement?.release();
      expect(db.state.row?.status).toBe("idle");
    });
  });
});
