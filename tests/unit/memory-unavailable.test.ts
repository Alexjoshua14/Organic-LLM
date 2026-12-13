import { afterEach, describe, expect, mock, test } from "bun:test";

import {
  diagnoseMemoryStoreFailure,
  MemoryUnavailableError,
} from "@/lib/memory/memory-store-failure";
import { readOllamaEmbedResponse } from "@/lib/memory/ollama-embed-response";

mock.module("server-only", () => ({}));

let searchFailure: Error = new Error("unset");

mock.module("@/lib/memory/client", () => ({
  getMemory: () => ({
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

describe("memory failure kinds", () => {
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
  });
});

describe("searchMemories failure", () => {
  afterEach(() => {
    searchFailure = new Error("unset");
  });

  test("says memory is unavailable on this instance without naming hosts", async () => {
    searchFailure = new Error(
      "Mem0 Ollama embedder (https://ollama.example.com, model=nomic-embed-text): Ollama /api/embed request failed — embedder unreachable"
    );
    const { searchMemories } = await import(`@/lib/memory/store?test=${crypto.randomUUID()}`);

    const error = (await searchMemories("synthetic query", "synthetic-user").catch(
      (e: unknown) => e
    )) as MemoryUnavailableError;

    expect(error.name).toBe("MemoryUnavailableError");
    expect(error.kind).toBe("embedder");
    expect(error.message).toBe(
      "Memory isn't available on this instance: the embedding service failed."
    );
  });
});
