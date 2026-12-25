import { isLocalOllamaUrl } from "./ollama-config";

import { models, providerModelSlug } from "@/lib/schemas/chat-models";

export type MemoryStoreFailureKind =
  | "embedder"
  | "qdrant"
  | "network"
  | "encryption"
  | "sqlite"
  | "mem0_llm"
  | "unknown";

export type MemoryStoreFailureDiagnosis = {
  kind: MemoryStoreFailureKind;
  /** Operator-facing hint for server logs (grep for `Memory store call failed [`). */
  hint: string;
};

/** Fixed, host-free wording: these reach the model, the chat UI and saved messages. */
const UNAVAILABLE_REASONS: Record<MemoryStoreFailureKind, string> = {
  embedder: "the embedding service failed",
  qdrant: "the memory store failed",
  network: "a memory service couldn't be reached",
  encryption: "memory decryption isn't set up correctly",
  sqlite: "local history storage failed",
  mem0_llm: "the memory model failed",
  unknown: "memory search failed",
};

export class MemoryUnavailableError extends Error {
  constructor(readonly kind: MemoryStoreFailureKind) {
    super(`Memory isn't available on this instance: ${UNAVAILABLE_REASONS[kind]}.`);
    this.name = "MemoryUnavailableError";
  }
}

/** Only our own fixed categories can reach a client or tool result. */
export function publicMemoryFailure(error: unknown): string {
  return error instanceof MemoryUnavailableError
    ? new MemoryUnavailableError(error.kind).message
    : "Memory isn't available on this instance. Try again later.";
}

function errorText(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }

  const parts: string[] = [
    error.name,
    error.message,
    String((error as Error & { code?: unknown }).code ?? ""),
  ];
  let cause: unknown = error.cause;

  while (cause instanceof Error && parts.length < 10) {
    parts.push(cause.message);
    cause = cause.cause;
  }

  return parts.join(" | ");
}

function matchesAny(text: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

/**
 * Classifies Mem0 / memory-store failures so server logs point at the right dependency
 * (Ollama embedder vs Qdrant vs local sqlite history vs OpenAI fact extraction).
 */
export function diagnoseMemoryStoreFailure(error: unknown): MemoryStoreFailureDiagnosis {
  const text = errorText(error);
  const lower = text.toLowerCase();

  if (
    matchesAny(lower, [
      /memorykeynotfounderror/,
      /memory_encryption_/,
      /memory encryption key/,
      /memory decryption failed/,
      /memory encrypted payload/,
    ])
  ) {
    return {
      kind: "encryption",
      hint: "Stored memories could not be decrypted — verify MEMORY_ENCRYPTION_CURRENT_KEY and every MEMORY_ENCRYPTION_KEY_K<n> used by stored memories are set on this instance.",
    };
  }

  if (matchesAny(lower, [/sqlite_cantopen/, /unable to open database file/, /readonly database/])) {
    return {
      kind: "sqlite",
      hint: "Mem0 auxiliary history database could not be opened — verify serverless deployments use an in-memory historyDbPath instead of the read-only application directory.",
    };
  }

  if (matchesAny(lower, [/better-sqlite3/, /could not locate the bindings file/, /node_sqlite3/])) {
    return {
      kind: "sqlite",
      hint: "Mem0 local history DB (better-sqlite3) failed — run `npm rebuild better-sqlite3` and ensure Next.js externalizes native modules (better-sqlite3, mem0ai).",
    };
  }

  if (
    matchesAny(lower, [
      /qdrant/,
      /memory_api/,
      /memory-api/,
      /unauthorized/,
      /forbidden/,
      /collection.*not found/,
      /wrong input/,
    ]) &&
    !matchesAny(lower, [/ollama embed/, /mem0 ollama embedder/])
  ) {
    return {
      kind: "qdrant",
      hint: "Memory vector store (Qdrant) failed — verify MEMORY_API_HOST, MEMORY_API_PORT, MEMORY_API_SECRET, MEMORY_CF_ACCESS_CLIENT_ID/SECRET (if the host is behind Cloudflare Access), and that the memories_v2 collection exists.",
    };
  }

  if (
    matchesAny(lower, [
      /mem0 ollama embedder/,
      /ollama embed/,
      /ollama list models failed/,
      /ollama pull failed/,
      /ollama batch embed/,
      /ensuring model exists/,
      /embedding dimension/,
      /dimension probe/,
      /\/api\/embed/,
      /nomic-embed/,
      /unexpected ollama embed/,
      /legacy embed dim/,
    ]) ||
    (lower.includes("fetch failed") &&
      matchesAny(lower, [/ollama/, /11434/, /embed/, /ensuring model exists/]))
  ) {
    const remote = !isLocalOllamaUrl();
    const authHint = remote
      ? "Set OLLAMA_API_KEY for remote Ollama proxies, and OLLAMA_CF_ACCESS_CLIENT_ID/SECRET if the host is behind Cloudflare Access."
      : "Ensure Ollama is running locally and the embed model is pulled.";

    if (matchesAny(lower, [/no embedding vector/, /batch embed returned no embeddings/])) {
      return {
        kind: "embedder",
        hint: "Mem0 Ollama embedder returned no vector — the host answered but the response had no embedding. Likely empty input, unexpected response shape, or a non-embed model. Verify OLLAMA_URL and OLLAMA_EMBED_MODEL.",
      };
    }

    return {
      kind: "embedder",
      hint: `Mem0 Ollama embedder unreachable — verify OLLAMA_URL, OLLAMA_EMBED_MODEL, and ${authHint}`,
    };
  }

  if (
    matchesAny(lower, [
      /fetch failed/,
      /enotfound/,
      /eai_again/,
      /econnrefused/,
      /econnreset/,
      /etimedout/,
      /ehostunreach/,
      /enetunreach/,
    ]) &&
    !lower.includes("openai")
  ) {
    return {
      kind: "network",
      hint: "A memory dependency could not be reached — verify MEMORY_API_HOST and OLLAMA_URL resolve and accept connections from this instance (tailnet-only addresses do not from serverless hosts).",
    };
  }

  if (
    matchesAny(lower, [
      /openai/,
      /invalid api key/,
      /incorrect api key/,
      /fact extraction/,
      /customprompt/,
    ])
  ) {
    return {
      kind: "mem0_llm",
      hint: `Mem0 fact-extraction LLM failed — verify OPENAI_API_KEY and that ${providerModelSlug(models.openai.luna.id)} (mem0-config) is available.`,
    };
  }

  return {
    kind: "unknown",
    hint: "Memory store call failed — check server logs for embedder (OLLAMA_*), Qdrant (MEMORY_API_*), sqlite (better-sqlite3), and OpenAI (OPENAI_API_KEY).",
  };
}
