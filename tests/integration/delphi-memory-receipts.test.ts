import type { VectorStore, VectorStoreResult } from "mem0ai/oss";

import { beforeEach, describe, expect, mock, test } from "bun:test";
import { Memory } from "mem0ai/oss";

import { isEncrypted, resetMemoryEncryptionKeyCache } from "@/lib/crypto/memory-encryption";
import { EncryptedVectorStore } from "@/lib/memory/encrypted-vector-store";

const owner = "profile-owner";
const text = "Send reminders to tea@example.com";
const redacted = "Send reminders to [EMAIL]";
const get = mock(async (_id: string): Promise<VectorStoreResult | null> => null);
const list = mock(async () => {
  throw new Error("A receipt must never list the account");
});
let inserted: VectorStoreResult;

// Use the installed Mem0 add/get mapping and the application's encryption wrapper. Only the
// vector backend, embeddings, telemetry and history are fake. Never initialize a network client.
const memory = Object.assign(Object.create(Memory.prototype), {
  _ensureInitialized: async () => {},
  _captureEvent: async () => {},
  embedder: { embed: async () => [1] },
  db: { addHistory: async () => {} },
  vectorStore: new EncryptedVectorStore({
    insert: async (_vectors: number[][], ids: string[], payloads: VectorStoreResult["payload"][]) => {
      inserted = { id: ids[0], payload: payloads[0] };
    },
    get,
    list,
  } as unknown as VectorStore),
});
const add = mock(memory.add.bind(memory));
const getById = mock(memory.get.bind(memory));
const getAll = mock(memory.getAll.bind(memory));
mock.module("@/lib/memory/client", () => ({ getMemory: () => ({ add, get: getById, getAll }) }));
mock.module("@/data/supabase/memory-quality", () => ({ insertMemoryQualityEventRow: async () => {} }));

const { createDelphiMemoryTools } = await import("@/lib/llm/delphi-memory-tools");

async function commit() {
  const writes: Array<{ type: string }> = [];
  const { tools } = createDelphiMemoryTools({
    sbUserId: owner,
    chatId: "chat",
    writer: { write: (part) => writes.push(part) },
  });
  const result = await tools.commit_memory.execute!(
    { text, topic: "" },
    { toolCallId: "commit", messages: [] }
  );

  return { result, writes };
}

describe("Delphi memory receipt through the encrypted store", () => {
  beforeEach(() => {
    delete process.env.WRITE_RECEIPTS_DISABLED;
    process.env.REDACT_PII_IN_MEMORY = "true";
    process.env.MEMORY_ENCRYPTION_CURRENT_KEY = "k1";
    process.env.MEMORY_ENCRYPTION_KEY_K1 = Buffer.alloc(32, 12).toString("base64");
    resetMemoryEncryptionKeyCache();
    add.mockClear();
    get.mockReset().mockImplementation(async () => inserted);
    getById.mockClear();
    getAll.mockClear();
    list.mockClear();
  });

  test("reads just the inserted id even when the memory is outside the first 2,000 rows", async () => {
    const { result, writes } = await commit();

    expect(add).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith([{ role: "user", content: redacted }], expect.objectContaining({
      userId: owner,
      infer: false,
    }));
    expect(isEncrypted(inserted.payload.data)).toBe(true);
    expect(getAll).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(inserted.id);
    expect(result).toMatchObject({
      success: true,
      receipt: { store: "memory", id: inserted.id, status: "verified", timestamp: inserted.payload.createdAt },
    });
    expect(writes.map((part) => part.type)).toEqual(["data-memoryCommitted"]);
  });

  test.each([
    ["missing", () => null],
    ["wrong id", () => ({ ...inserted, id: "another-id" })],
    ["foreign", () => ({ ...inserted, payload: { ...inserted.payload, userId: "other" } })],
    ["no owner", () => ({ ...inserted, payload: { ...inserted.payload, userId: undefined } })],
    ["untrusted metadata", () => ({ ...inserted, payload: {
      ...inserted.payload, userId: "other", user_id: owner, metadata: { userId: owner },
    } })],
  ] as const)("treats %s exactly like an absent memory", async (_label, read) => {
    get.mockImplementationOnce(async () => read());
    const { result, writes } = await commit();

    expect(result).toMatchObject({ status: "pending", receipt: { id: inserted.id, reason: "missing" } });
    expect(result).not.toHaveProperty("success");
    expect(result).not.toHaveProperty("memories");
    expect(JSON.stringify(result)).not.toContain("other");
    expect(writes).toEqual([]);
    expect(add).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledTimes(1);
    expect(getAll).not.toHaveBeenCalled();
  });

  test("requires the stored text to match the redacted message", async () => {
    get.mockImplementationOnce(async () => ({
      ...inserted, payload: { ...inserted.payload, data: text },
    }));
    const { result, writes } = await commit();

    expect(result).toMatchObject({ status: "pending", receipt: { reason: "mismatch", fields: ["text"] } });
    expect(JSON.stringify(result)).not.toContain(text);
    expect(writes).toEqual([]);
  });

  test("a decryption failure stays pending without retry or success feedback", async () => {
    get.mockImplementationOnce(async () => ({
      ...inserted, payload: { ...inserted.payload, data: "v1:k1:bad:bad:bad" },
    }));
    const { result, writes } = await commit();

    expect(result).toMatchObject({ status: "pending", receipt: { reason: "unavailable" } });
    expect(result).not.toHaveProperty("success");
    expect(writes).toEqual([]);
    expect(add).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledTimes(1);
    expect(getAll).not.toHaveBeenCalled();
  });

  test("disabling receipts skips all read-back", async () => {
    process.env.WRITE_RECEIPTS_DISABLED = "true";
    const { result } = await commit();

    expect(result).toMatchObject({ success: true });
    expect(result).not.toHaveProperty("receipt");
    expect(get).not.toHaveBeenCalled();
    expect(getAll).not.toHaveBeenCalled();
  });
});
