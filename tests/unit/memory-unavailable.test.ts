import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";

import {
  diagnoseMemoryStoreFailure,
  MemoryUnavailableError,
} from "@/lib/memory/memory-store-failure";
import { readOllamaEmbedResponse } from "@/lib/memory/ollama-embed-response";

mock.module("server-only", () => ({}));

let searchFailure: Error = new Error("unset");

mock.module("@/lib/memory/client", () => ({
  getMemory: () => ({
    getAll: async () => {
      throw searchFailure;
    },
    search: async () => {
      throw searchFailure;
    },
  }),
}));

async function parseFailure(res: Response): Promise<Error> {
  try {
    await readOllamaEmbedResponse(res);
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected the reply to be rejected");
}

describe("readOllamaEmbedResponse", () => {
  test("passes JSON replies through", async () => {
    const res = new Response(JSON.stringify({ embeddings: [[0.5]] }), { status: 200 });

    expect(await readOllamaEmbedResponse(res)).toEqual({ embeddings: [[0.5]] });
  });

  test("masks JSON error bodies and rejects a non-object response", async () => {
    const response = new Response(JSON.stringify({ error: "private diagnostic" }), { status: 401 });

    expect(await readOllamaEmbedResponse(response)).toEqual({ error: "Embedding request failed" });
    const error = await parseFailure(new Response("null"));

    expect(error.message).toContain("embedding response object");
  });

  test.each([
    [
      "a bot challenge",
      new Response("<html><body>Just a moment...</body></html>", {
        status: 403,
        headers: { "cf-mitigated": "challenge" },
      }),
      "Cloudflare challenge (403)",
    ],
    [
      "a gateway error page",
      new Response("<!doctype html><title>Bad gateway</title>", { status: 502 }),
      "Service error (502)",
    ],
    [
      "a sign-in page",
      new Response("<!doctype html><title>Sign in</title>", { status: 200 }),
      "web page instead of JSON (200)",
    ],
    ["plain text", new Response("upstream unavailable", { status: 503 }), "Service error (503)"],
  ])("names %s without echoing its body", async (_name, res, expected) => {
    const error = await parseFailure(res);

    expect(error.message).toContain(expected);
    expect(error.message).not.toMatch(/<|upstream unavailable/);
    expect(diagnoseMemoryStoreFailure(error).kind).toBe("embedder");
  });
});

describe("searchMemories failure", () => {
  let restore: () => void;
  beforeEach(async () => {
    const authority = await import("@/lib/memory/lifecycle/authority");
    const fence = spyOn(authority, "readMemoryFence").mockResolvedValue({
      enabled: true,
      generation: 0,
      sequence: 0,
    });
    const rows = spyOn(authority, "readManagedMemories").mockImplementation(async () => {
      throw searchFailure;
    });
    const service = await import("@/lib/memory/lifecycle/service");
    const snapshot = spyOn(service.memoryRepository, "records").mockImplementation(async () => {
      throw searchFailure;
    });
    const read = spyOn(service.memoryRepository, "fence").mockResolvedValue({
      enabled: true,
      generation: 0,
      sequence: 0,
    });
    restore = () => {
      read.mockRestore();
      snapshot.mockRestore();
      rows.mockRestore();
      fence.mockRestore();
    };
  });
  afterEach(() => {
    restore();
    searchFailure = new Error("unset");
  });

  test("says memory is unavailable on this instance without naming hosts", async () => {
    searchFailure = new Error(
      "Mem0 Ollama embedder (https://ollama.example.com, model=nomic-embed-text): Ollama /api/embed request failed — embedder unreachable"
    );
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});

    try {
      const { searchMemories } = await import(`@/lib/memory/store?test=${crypto.randomUUID()}`);

      const error = (await searchMemories("synthetic query", "synthetic-user").catch(
        (e: unknown) => e
      )) as MemoryUnavailableError;

      expect(error.name).toBe("MemoryUnavailableError");
      expect(error.kind).toBe("embedder");
      expect(error.message).toBe(
        "Memory isn't available on this instance: the embedding service failed."
      );
      expect(error.message).not.toContain("synthetic query");
      expect(error.message).not.toMatch(/https?:\/\/|ollama\.example/);

      const logged = errorSpy.mock.calls.map((call) => call.join(" ")).join("\n");

      expect(logged.match(/\[embedder\]/g)).toHaveLength(1);
      expect(logged).toContain("OLLAMA_URL");
      expect(logged).not.toContain("synthetic query");
      expect(logged).not.toContain("https://ollama.example.com");
      expect(logged).not.toContain("/api/embed request failed");
    } finally {
      errorSpy.mockRestore();
    }
  });

  test("reports an unavailable store for a list without returning infrastructure details", async () => {
    searchFailure = new Error("Qdrant unauthorized for private.example.invalid");
    const { getAllMemories } = await import(`@/lib/memory/store?test=${crypto.randomUUID()}`);

    await expect(getAllMemories("user")).rejects.toThrow("the memory store failed");
  });

  test("maps network failures to a host-free unavailable error", async () => {
    searchFailure = new TypeError("fetch failed", {
      cause: new Error("getaddrinfo ENOTFOUND store.example.com"),
    });
    const { searchMemories } = await import(`@/lib/memory/store?test=${crypto.randomUUID()}`);

    const error = (await searchMemories("another synthetic", "synthetic-user").catch(
      (e: unknown) => e
    )) as MemoryUnavailableError;

    expect(error.kind).toBe("network");
    expect(error.message).toBe(
      "Memory isn't available on this instance: a memory service couldn't be reached."
    );
    expect(error.message).not.toContain("store.example.com");
  });

  test("maps qdrant failures without echoing auth details", async () => {
    searchFailure = new Error("Qdrant unauthorized 401");
    const { searchMemories } = await import(`@/lib/memory/store?test=${crypto.randomUUID()}`);

    const error = (await searchMemories("q", "synthetic-user").catch(
      (e: unknown) => e
    )) as MemoryUnavailableError;

    expect(error.kind).toBe("qdrant");
    expect(error.message).toBe("Memory isn't available on this instance: the memory store failed.");
  });
});
