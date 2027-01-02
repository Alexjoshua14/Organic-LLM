import { describe, expect, test } from "bun:test";

import {
  appendSessionFiled,
  discardLegacyReceipts,
  filterSessionFiledByWindow,
  parseMemoryCommitFailed,
  parseMemoryCommitted,
  removeSessionFiled,
  sessionFiledStorageKey,
} from "@/app/sandbox/prototypes/memory-ingest/_lib/memory-ingest-filed";
import { MEMORY_INGEST_RESUME_WINDOW_MS } from "@/lib/chat/memory-ingest";

import type { FiledMemory } from "@/app/sandbox/prototypes/memory-ingest/_lib/memory-ingest-filed";

function sampleFiled(overrides: Partial<FiledMemory> = {}): FiledMemory {
  return {
    id: "mem_1",
    revision: 1,
    text: "Prefers tea",
    topic: "prefs",
    ts: 1_700_000_000_000,
    ...overrides,
  };
}

describe("parseMemoryCommitted", () => {
  test("parses a data-memoryCommitted part into a FiledMemory (trimmed)", () => {
    const filed = parseMemoryCommitted({
      type: "data-memoryCommitted",
      data: { id: "mem_123", revision: 2, text: "  Prefers Bun over npm  ", topic: " tooling " },
    });

    expect(filed).not.toBeNull();
    expect(filed?.id).toBe("mem_123");
    expect(filed?.revision).toBe(2);
    expect(filed?.text).toBe("Prefers Bun over npm");
    expect(filed?.topic).toBe("tooling");
    expect(typeof filed?.ts).toBe("number");
  });

  test.each([
    { id: null, revision: 1 },
    { id: " ", revision: 1 },
    { id: "x" },
    { id: "x", revision: 0 },
    { id: "x", revision: 1.5 },
    { id: "x", revision: "1" },
  ])("a receipt needs a confirmed identity and revision (%j)", (invalid) => {
    expect(
      parseMemoryCommitted({
        type: "data-memoryCommitted",
        data: { ...invalid, text: "Born in Auckland" },
      })
    ).toBeNull();
  });

  test("returns null without real saved text", () => {
    expect(
      parseMemoryCommitted({
        type: "data-memoryCommitted",
        data: { id: "x", revision: 1, text: "   " },
      })
    ).toBeNull();
    expect(parseMemoryCommitted({ type: "data-memoryCommitted", data: {} })).toBeNull();
  });

  test("ignores unrelated or malformed stream parts", () => {
    expect(parseMemoryCommitted({ type: "data-aiAction", data: { action: "memory" } })).toBeNull();
    expect(parseMemoryCommitted(null)).toBeNull();
    expect(parseMemoryCommitted("nope")).toBeNull();
  });
});

describe("parseMemoryCommitFailed", () => {
  test("parses a data-memoryCommitFailed part", () => {
    const failed = parseMemoryCommitFailed({
      type: "data-memoryCommitFailed",
      data: { text: "Alex, Noe Valley", topic: "location", error: "Too many memory add requests" },
    });

    expect(failed).not.toBeNull();
    expect(failed?.text).toBe("Alex, Noe Valley");
    expect(failed?.topic).toBe("location");
    expect(failed?.error).toBe("Too many memory add requests");
    expect(typeof failed?.ts).toBe("number");
  });

  test("returns null without text or error", () => {
    expect(
      parseMemoryCommitFailed({
        type: "data-memoryCommitFailed",
        data: { text: "x", error: "   " },
      })
    ).toBeNull();
    expect(parseMemoryCommitFailed({ type: "data-memoryCommitted", data: {} })).toBeNull();
  });
});

describe("session filed helpers", () => {
  test("sessionFiledStorageKey scopes by chat id", () => {
    expect(sessionFiledStorageKey("chat-a")).toBe("memory-ingest-filed:chat-a");
  });

  test("appendSessionFiled prepends and dedupes by id", () => {
    const a = sampleFiled({ id: "mem_a", text: "first", ts: 100 });
    const b = sampleFiled({ id: "mem_b", text: "second", ts: 200 });
    const updated = sampleFiled({ id: "mem_a", revision: 2, text: "first revised", ts: 300 });

    const once = appendSessionFiled([a], b);

    expect(once).toHaveLength(2);
    expect(once[0]?.id).toBe("mem_b");

    const twice = appendSessionFiled(once, updated);

    expect(twice).toHaveLength(2);
    expect(twice[0]?.text).toBe("first revised");
    expect(twice.filter((m) => m.id === "mem_a")).toHaveLength(1);
  });

  test("an older receipt or Undo acknowledgement cannot replace a later revision", () => {
    const current = sampleFiled({ revision: 3 });
    const stale = sampleFiled({ revision: 2 });
    expect(appendSessionFiled([current], stale)).toEqual([current]);
    expect(removeSessionFiled([current], stale.id, stale.revision)).toEqual([current]);
  });

  test("a legacy receipt is discarded without rehydrating or changing unrelated entries", () => {
    const storage = window.sessionStorage;
    const key = sessionFiledStorageKey("chat-a");
    storage.setItem(key, JSON.stringify([sampleFiled()]));
    storage.setItem("other-view", "kept");
    try {
      discardLegacyReceipts("chat-a");
      expect(storage.getItem(key)).toBeNull();
      expect(storage.getItem("other-view")).toBe("kept");
    } finally {
      storage.removeItem(key);
      storage.removeItem("other-view");
    }
  });

  test("removeSessionFiled drops by Mem0 id", () => {
    const items = [sampleFiled({ id: "mem_a" }), sampleFiled({ id: "mem_b", text: "keep me" })];

    expect(removeSessionFiled(items, "mem_a", 1)).toEqual([items[1]]);
  });

  test("filterSessionFiledByWindow drops stale filings", () => {
    const now = 2_000_000_000_000;
    const fresh = sampleFiled({ ts: now - 1_000 });
    const stale = sampleFiled({
      id: "old",
      ts: now - MEMORY_INGEST_RESUME_WINDOW_MS - 1,
    });

    const filtered = filterSessionFiledByWindow([fresh, stale], now);

    expect(filtered).toEqual([fresh]);
  });
});
