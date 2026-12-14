import { describe, expect, test } from "bun:test";

import {
  diagnoseMemoryStoreFailure,
  MemoryUnavailableError,
} from "@/lib/memory/memory-store-failure";

describe("diagnoseMemoryStoreFailure", () => {
  test("classifies Mem0 Ollama embedder connectivity failures", () => {
    const diagnosis = diagnoseMemoryStoreFailure(
      new Error(
        "Mem0 Ollama embedder (https://ollama.example.com, model=nomic-embed-text): Ollama /api/embed request failed — embedder unreachable",
        { cause: new TypeError("fetch failed") }
      )
    );

    expect(diagnosis.kind).toBe("embedder");
    expect(diagnosis.hint).toContain("OLLAMA_URL");
    expect(diagnosis.hint).toContain("OLLAMA_EMBED_MODEL");
    expect(diagnosis.hint).toContain("unreachable");
    expect(diagnosis.hint).not.toMatch(/https?:\/\//);
  });

  test("classifies a successful embed response that had no vector without calling it unreachable", () => {
    const diagnosis = diagnoseMemoryStoreFailure(
      new Error(
        'Mem0 Ollama embedder (https://ai.example.com, model=nomic-embed-text): Ollama embed returned no embedding vector (status=200, body={"embeddings":[]})'
      )
    );

    expect(diagnosis.kind).toBe("embedder");
    expect(diagnosis.hint).toContain("no vector");
    expect(diagnosis.hint).not.toContain("unreachable");
    expect(diagnosis.hint).not.toMatch(/https?:\/\//);
  });

  test("classifies mem0 ensureModelExists fetch failures", () => {
    const diagnosis = diagnoseMemoryStoreFailure(
      new Error("Error ensuring model exists: TypeError: fetch failed")
    );

    expect(diagnosis.kind).toBe("embedder");
  });

  test("classifies legacy and v2 embed HTTP failures the same way", () => {
    expect(diagnoseMemoryStoreFailure(new Error("Ollama embed failed: Forbidden")).kind).toBe(
      "embedder"
    );
    expect(
      diagnoseMemoryStoreFailure(new Error("Ollama embed failed: probe: Bad Gateway")).kind
    ).toBe("embedder");
    expect(
      diagnoseMemoryStoreFailure(new Error("Unexpected Ollama embed response shape")).kind
    ).toBe("embedder");
    expect(
      diagnoseMemoryStoreFailure(new Error("Legacy embed dim mismatch: got 768, expected 1536"))
        .kind
    ).toBe("embedder");
  });

  test("classifies better-sqlite3 binding failures", () => {
    const diagnosis = diagnoseMemoryStoreFailure(
      new Error("Could not locate the bindings file. Tried: node-v137-darwin-arm64")
    );

    expect(diagnosis.kind).toBe("sqlite");
    expect(diagnosis.hint).toContain("better-sqlite3");
  });

  test("classifies Qdrant auth failures", () => {
    const diagnosis = diagnoseMemoryStoreFailure(new Error("Qdrant unauthorized 401"));

    expect(diagnosis.kind).toBe("qdrant");
    expect(diagnosis.hint).toContain("MEMORY_API");
  });

  test("classifies a missing decryption key", () => {
    const error = new Error("Memory encryption key k2 is not available.");

    error.name = "MemoryKeyNotFoundError";

    expect(diagnoseMemoryStoreFailure(error).kind).toBe("encryption");
  });

  test("classifies an unreachable dependency outside the embedder", () => {
    const error = new TypeError("fetch failed", {
      cause: new Error("getaddrinfo ENOTFOUND store.example.com"),
    });

    expect(diagnoseMemoryStoreFailure(error).kind).toBe("network");
    expect(diagnoseMemoryStoreFailure(error).hint).not.toMatch(/https?:\/\//);
  });

  test("classifies OpenAI fact-extraction failures", () => {
    const diagnosis = diagnoseMemoryStoreFailure(
      new Error("401 Incorrect API key provided: sk-***")
    );

    expect(diagnosis.kind).toBe("mem0_llm");
    expect(diagnosis.hint).toContain("OPENAI_API_KEY");
  });
});

test("classifies production SQLite open failures with a serverless history hint", () => {
  const error = Object.assign(new Error("unable to open database file"), {
    name: "SqliteError",
    code: "SQLITE_CANTOPEN",
  });
  const diagnosis = diagnoseMemoryStoreFailure(error);
  expect(diagnosis.kind).toBe("sqlite");
  expect(diagnosis.hint).toContain("historyDbPath");
  expect(JSON.stringify(diagnosis)).not.toContain("SQLITE_CANTOPEN");
});

test("MemoryUnavailableError messages stay host-free for every kind", () => {
  const kinds = [
    "embedder",
    "qdrant",
    "network",
    "encryption",
    "sqlite",
    "mem0_llm",
    "unknown",
  ] as const;

  for (const kind of kinds) {
    const error = new MemoryUnavailableError(kind);

    expect(error.message).toMatch(/^Memory isn't available on this instance:/);
    expect(error.message).not.toMatch(/https?:\/\/|localhost|OLLAMA_|MEMORY_API_|sk-/i);
  }
});
