import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { runMemoryStore } from "@/lib/memory/run-memory-store";

describe("runMemoryStore", () => {
  let savedSecret: string | undefined;

  beforeEach(() => {
    savedSecret = process.env.MEMORY_API_SECRET;
    // Set a secret so the unrelated "missing secret" warning path stays quiet.
    process.env.MEMORY_API_SECRET = "test-secret";
  });

  afterEach(() => {
    if (savedSecret === undefined) {
      delete process.env.MEMORY_API_SECRET;
    } else {
      process.env.MEMORY_API_SECRET = savedSecret;
    }
  });

  test("returns the operation result on success", async () => {
    const result = await runMemoryStore("contextLabel", async () => 42);

    expect(result).toBe(42);
  });

  test("logs a MEMORY_API hint and re-throws on failure", async () => {
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});
    const boom = new Error("Qdrant unauthorized 401");

    let caught: unknown;

    try {
      await runMemoryStore("searchMemories", async () => {
        throw boom;
      });
    } catch (error) {
      caught = error;
    } finally {
      expect(caught).toBe(boom);
      expect(errorSpy.mock.calls.length).toBeGreaterThan(0);

      const logged = errorSpy.mock.calls.map((call) => call.join(" ")).join("\n");

      expect(logged).toContain("searchMemories");
      expect(logged).toContain("[qdrant]");
      expect(logged).toContain("MEMORY_API");
      expect(logged).not.toContain("Qdrant unauthorized 401");

      errorSpy.mockRestore();
    }
  });

  test("logs embedder hint when Ollama embedder is unreachable", async () => {
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});
    const boom = new Error(
      "Mem0 Ollama embedder (http://localhost:11434, model=nomic-embed-text): Ollama /api/embed request failed — embedder unreachable",
      { cause: new TypeError("fetch failed") }
    );

    try {
      await runMemoryStore("searchMemories", async () => {
        throw boom;
      });
    } catch {
      // expected
    } finally {
      const logged = errorSpy.mock.calls.map((call) => call.join(" ")).join("\n");

      expect(logged).toContain("[embedder]");
      expect(logged).toContain("OLLAMA_URL");
      expect(logged).not.toContain("http://localhost:11434");

      errorSpy.mockRestore();
    }
  });
});
