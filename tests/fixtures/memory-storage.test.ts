import type { MemoryFence } from "@/lib/memory/lifecycle/state";

import { beforeEach, describe, expect, mock, test } from "bun:test";

// Only the external clients are replaced. This includes no real vector data or keys.
const owner = "profile-owner";
const text = "Send reminders to tea@example.com";
const redacted = "Send reminders to [EMAIL]";
const mockPoint = mock(
  async (
    _collection: string,
    _input: { points: { id: string; payload: Record<string, unknown> }[] }
  ) => ({ status: "completed" })
);
const embed = mock(async (_value: string) => Array(768).fill(0.05));
mock.module("@/config/memory-qdrant-client", () => ({
  getMemoryQdrantClient: () => ({
    upsert: mockPoint,
    scroll: async () => ({ points: [] }),
    delete: async () => ({ status: "completed" }),
  }),
}));
mock.module("@/lib/memory/client", () => ({
  getMemory: () => {
    throw new Error("no Mem0 mutation or listing");
  },
}));
mock.module("@/lib/memory/mem0-ollama-embedder", () => ({
  Mem0OllamaEmbedder: class {
    embed = embed;
  },
}));
mock.module("@/data/supabase/memory-quality", () => ({
  insertMemoryQualityEventRow: async () => {},
}));

type Row = {
  owner_id: string;
  memory_id: string;
  revision: number;
  status: string;
  changed_at: number;
  ciphertext: string;
  point_id: string;
  updated_at: string;
};
let row: Row | undefined;
let fence: MemoryFence;
let simulate: (input: Row) => Partial<Row> | null;
const lookups: string[] = [];
const commits = mock((args: Record<string, unknown>) => {
  expect(args.p_owner).toBe(owner);
  expect(args.p_generation).toBe(fence.generation);
  if (args.p_action === "archive" && row) {
    expect(args.p_id).toBe(row.memory_id);
    expect(args.p_revision).toBe(row.revision);
    expect(args.p_point).toBe(row.point_id);
    fence = { ...fence, generation: fence.generation + 1, sequence: fence.sequence + 1 };
    row = {
      ...row,
      revision: row.revision + 1,
      status: "archived",
      ciphertext: String(args.p_ciphertext),
      changed_at: fence.sequence,
      updated_at: new Date().toISOString(),
    };
    return { owner_id: owner, ...fence };
  }
  expect(args.p_action).toBe("create");
  expect(args.p_revision).toBe(0);
  fence = { ...fence, sequence: fence.sequence + 1 };
  row = {
    owner_id: owner,
    memory_id: String(args.p_id),
    revision: 1,
    status: "active",
    ciphertext: String(args.p_ciphertext),
    point_id: String(args.p_point),
    changed_at: fence.sequence,
    updated_at: new Date().toISOString(),
  };
  return { owner_id: owner, ...fence };
});
mock.module("@/lib/supabase/supabase-admin", () => ({
  supabaseAdmin: {
    rpc(name: string, args: Record<string, unknown>) {
      expect(args.p_owner).toBe(owner);
      return {
        throwOnError: async () => {
          if (name === "read_memory_fence") return { data: { ...fence } };
          if (name === "reserve_memory_index") return { data: "synthetic-lease" };
          if (name === "commit_memory_change") return { data: commits(args) };
          throw new Error("Unexpected RPC");
        },
      };
    },
    from(table: string) {
      let scopedOwner: string | undefined;
      let id: string | undefined;
      return {
        select() {
          return this;
        },
        delete() {
          return this;
        },
        limit() {
          return this;
        },
        order() {
          return this;
        },
        eq(key: string, value: string) {
          if (key === "owner_id") scopedOwner = value;
          return this;
        },
        in(key: string, ids: string[]) {
          expect(key).toBe("memory_id");
          expect(ids.length).toBe(1);
          id = ids[0];
          return this;
        },
        async throwOnError() {
          expect(scopedOwner).toBe(owner);
          if (table === "memory_index_leases") return { data: null };
          expect(table).toBe("memory_lifecycle_records");
          if (!id) throw new Error("A receipt may not list the corpus");
          lookups.push(id);
          const visible = row && id === row.memory_id ? simulate(row) : null;
          return { data: visible ? [visible] : [] };
        },
      };
    },
  },
}));

const { createDelphiMemoryTools } = await import("@/lib/llm/delphi-memory-tools");
const { unpackMemory } = await import("@/lib/memory/lifecycle/authority");
const { encryptForStorage } = await import("@/lib/crypto/message-encryption");
const { addMemoryForUser, archiveMemoryForUser } = await import("@/lib/memory/operations");
const { getArchiveTarget, getMemoryById } = await import("@/lib/memory/store");
const { MemoryOff } = await import("@/lib/memory/lifecycle/state");
const { searchMemoriesWithL1Cache } = await import("@/lib/memory/memory-search-cache");

async function commit() {
  const writes: unknown[] = [];
  const { tools } = createDelphiMemoryTools({
    sbUserId: owner,
    chatId: "chat",
    sourceMessageId: "utterance",
    memoryGeneration: 1,
    writer: { write: (part) => writes.push(part) },
  });
  const result = await tools.commit_memory.execute!(
    { text, topic: "" },
    { toolCallId: "commit", messages: [] }
  );
  return { writes, result };
}

beforeEach(() => {
  delete process.env.WRITE_RECEIPTS_DISABLED;
  process.env.ORGANIC_LLM_ROOT_SECRET = "local-test-only";
  process.env.REDACT_PII_IN_MEMORY = "true";
  fence = { enabled: true, generation: 1, sequence: 1 };
  row = undefined;
  mockPoint.mockClear();
  embed.mockClear();
  commits.mockClear();
  lookups.length = 0;
  simulate = (record) => record;
});

describe("Delphi write and encrypted receipt", () => {
  test("an id-only vector pointer and a bound encrypted record are read through the authenticated owner", async () => {
    const { result, writes } = await commit();
    expect(row).toBeDefined();
    expect(commits).toHaveBeenCalledTimes(1);
    expect(embed).toHaveBeenCalledWith(redacted);
    expect(JSON.stringify(mockPoint.mock.calls)).not.toMatch(/tea@example|Send reminders/);
    expect(row!.ciphertext.startsWith("enc:")).toBe(true);
    expect(row!.ciphertext).not.toContain("Send reminders");
    expect(unpackMemory(owner, row).item).toMatchObject({
      text: redacted,
      revision: 1,
      source: {
        kind: "inferred",
        speaker: "assistant",
        channel: "delphi",
        threadId: "chat",
        messageId: "utterance",
        callId: "commit",
      },
    });
    expect(mockPoint.mock.calls[0]![1].points[0]).toMatchObject({
      id: row!.point_id,
      payload: { organic_memory_id: row!.memory_id, userId: owner, data: "" },
    });
    expect(lookups).toEqual([row!.memory_id, row!.memory_id]);
    expect(result).toMatchObject({
      success: true,
      receipt: { status: "verified", id: row!.memory_id },
    });
    expect(writes).toEqual([
      {
        type: "data-memoryCommitted",
        transient: true,
        data: { id: row!.memory_id, text: redacted, revision: 1 },
      },
    ]);
  });
  test.each(["delphi", "dmz_intake"])(
    "a %s receipt can be archived while recall stays off",
    async (channel) => {
      const dmz = channel === "dmz_intake";
      if (dmz) {
        await addMemoryForUser(owner, {
          messages: [{ role: "user", content: text }],
          metadata: { source: channel, dmzEntryId: "fictional-entry" },
          generation: 1,
          infer: false,
        });
      } else {
        await commit();
      }
      const id = row!.memory_id;

      fence = { enabled: false, generation: 2, sequence: 3 };
      await expect(getMemoryById(id, owner)).rejects.toThrow(MemoryOff);
      expect(await getArchiveTarget(id, owner)).toEqual({
        id,
        userId: owner,
        revision: 1,
        dmzEntryId: dmz ? "fictional-entry" : undefined,
      });
      expect((await archiveMemoryForUser(owner, id, 1, "wrong-entry")).data).toBeNull();
      expect((await archiveMemoryForUser(owner, id, 0)).data).toBeNull();
      expect(commits).toHaveBeenCalledTimes(1);
      const undo = await archiveMemoryForUser(owner, id, 1, dmz ? "fictional-entry" : undefined);

      expect(undo).toEqual({ data: true, error: null });
      expect(fence.enabled).toBe(false);
      await expect(getMemoryById(id, owner)).rejects.toThrow(MemoryOff);
      expect(unpackMemory(owner, row).item).toMatchObject({
        status: "archived",
        revision: 2,
        text: redacted,
        history: [{ revision: 1, action: "archive", text: redacted }],
      });
      fence = { enabled: true, generation: 4, sequence: 5 };
      expect(await getMemoryById(id, owner)).toBeNull();
      expect(await getArchiveTarget(id, owner)).toBeNull();
      expect(commits).toHaveBeenCalledTimes(2);
      expect(mockPoint).toHaveBeenCalledTimes(1);
      expect(embed).toHaveBeenCalledTimes(1);
    }
  );

  test.each([
    "foreign",
    "missing",
    "wrong-id",
    "wrong-revision",
    "wrong-state",
    "plaintext",
    "decrypt-failure",
  ])("uncertain %s has no success or leaked receipt", async (kind) => {
    simulate = (record) => {
      if (kind === "missing") return null;
      if (kind === "foreign") return { ...record, owner_id: "other" };
      if (kind === "wrong-id") return { ...record, memory_id: "other" };
      if (kind === "wrong-revision") return { ...record, revision: 15 };
      if (kind === "wrong-state") return { ...record, status: "archived" };
      if (kind === "plaintext")
        return { ...record, ciphertext: JSON.stringify(unpackMemory(owner, record).item) };
      return { ...record, ciphertext: "enc:broken" };
    };
    const { result, writes } = await commit();
    expect(result).toMatchObject({ status: "pending", receipt: { status: "pending" } });
    expect(result).not.toHaveProperty("memories");
    expect(JSON.stringify(result)).not.toMatch(/other|tea@example/);
    expect(writes).toEqual([]);
    expect(commits).toHaveBeenCalledTimes(1);
  });
  test("mismatched decrypted text is pending and never retried", async () => {
    simulate = (record) => ({
      ...record,
      ciphertext: encryptForStorage(JSON.stringify({ ...unpackMemory(owner, record).item, text }), {
        userId: owner,
        threadId: "memory/" + record.memory_id + "/1",
        fieldName: "memory.lifecycle",
      }),
    });
    const { result, writes } = await commit();
    expect(result).toMatchObject({
      status: "pending",
      receipt: { reason: "mismatch", fields: ["text"] },
    });
    expect(writes).toEqual([]);
    expect(commits).toHaveBeenCalledTimes(1);
  });
  test("a lost response cannot grant a second write for the same tool call", async () => {
    await commit();
    await commit();
    expect(commits).toHaveBeenCalledTimes(1);
    expect(mockPoint).toHaveBeenCalledTimes(1);
  });
  test("Memory-off even when the prompt was already assembled with memory enabled", async () => {
    fence = { enabled: false, generation: 2, sequence: 2 };
    const { result, writes } = await commit();
    expect(result).toMatchObject({ success: false });
    expect(writes).not.toContainEqual(expect.objectContaining({ type: "data-memoryCommitted" }));
    expect(mockPoint).not.toHaveBeenCalled();
    expect(commits).not.toHaveBeenCalled();
  });
  test("disabled receipts skip the read-back, preserving the duplicate admission check", async () => {
    process.env.WRITE_RECEIPTS_DISABLED = "true";
    const { result } = await commit();
    expect(result).toMatchObject({ success: true });
    expect(result).not.toHaveProperty("receipt");
    expect(lookups).toHaveLength(1);
  });
});

describe("L1 cannot bypass the durable authority", () => {
  test("a warmed query loses access after a correction, archive, new write and off/on", async () => {
    const search = mock(async () => ({
      data: { results: [{ id: "synthetic", memory: "old" }], relations: [] },
      error: null,
    }));
    const read = () =>
      searchMemoriesWithL1Cache(owner, "What drink?", 3, {
        permit: async () => (fence.enabled ? { ...fence } : null),
        search,
      });
    expect((await read()).metrics.cacheHit).toBe(false);
    expect((await read()).metrics.cacheHit).toBe(true);
    search.mockImplementation(async () => ({
      data: { results: [{ id: "synthetic", memory: "fresh" }], relations: [] },
      error: null,
    }));
    fence.generation++;
    fence.sequence++;
    expect((await read()).result.data?.results[0]?.memory).toBe("fresh");
    search.mockImplementation(async () => ({ data: { results: [], relations: [] }, error: null }));
    fence.generation++;
    fence.sequence++;
    expect((await read()).result.data?.results).toEqual([]);
    fence.sequence++;
    expect((await read()).metrics.cacheHit).toBe(false);
    fence.enabled = false;
    expect((await read()).result.data).toBeNull();
    expect(search).toHaveBeenCalledTimes(4);
    fence.enabled = true;
    fence.generation += 2;
    fence.sequence += 2;
    expect((await read()).metrics.cacheHit).toBe(false);
  });
  test("a slow answer cannot return or fill the cache after revocation", async () => {
    const search = mock(async () => {
      fence.generation++;
      fence.sequence++;
      return { data: { results: [{ id: "bad", memory: "revoked" }], relations: [] }, error: null };
    });
    const response = await searchMemoriesWithL1Cache(owner, "delayed", 2, {
      permit: async () => ({ ...fence }),
      search,
    });
    expect(response.result.data).toBeNull();
    expect(JSON.stringify(response)).not.toContain("revoked");
    const second = await searchMemoriesWithL1Cache(owner, "delayed", 2, {
      permit: async () => ({ ...fence }),
      search,
    });
    expect(second.metrics.cacheHit).toBe(false);
  });
});
