/**
 * Shared Qdrant client (Next server and Bun CLI scripts). Not marked `server-only` so scripts
 * like `migrate-memories-v2.ts` can import it; app entry points (`mem0-config`, `lib/memory/*`)
 * enforce server boundaries. Connection settings live in `lib/memory/qdrant-config.ts`.
 */
import type { QdrantClient } from "@qdrant/js-client-rest";

import { createQdrantClient } from "@/lib/memory/qdrant-config";

let client: QdrantClient | null = null;

export function getMemoryQdrantClient(): QdrantClient {
  client ??= createQdrantClient();

  return client;
}
