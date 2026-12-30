import "server-only";

import type { RabbitHoleRoutingSource } from "@/lib/chat/thread-routing-candidates";
import type { MemoryFence } from "@/lib/memory/lifecycle/state";
import type { createLlmBudgetHooks } from "@/lib/plans/llm-budget-hooks";
import type { RabbitHoleNode, RabbitHoleSession } from "@/lib/schemas/rabbitHoleSchemas";

import { createHash } from "node:crypto";

import { memoryPermit, memoryStillCurrent } from "@/lib/memory/lifecycle/authority";
import { fingerprint, stampDerivative } from "@/lib/memory/lifecycle/derivatives";
import { MemoryConflict } from "@/lib/memory/lifecycle/state";

/** Captured by an authenticated caller before after(). Never reconstructed from a session. */
export type RabbitHoleGenerationRequest = {
  ownerId: string;
  memoryGeneration: number | null;
};

export type RabbitHoleMemoryAccess = { ownerId: string; fence: MemoryFence };

export async function generationMemoryAccess(
  ownerId: string,
  request?: RabbitHoleGenerationRequest,
  permit = memoryPermit
): Promise<RabbitHoleMemoryAccess | null> {
  // Resuming an old job or a turn with memory disabled must not opt it in.
  if (request && request.ownerId !== ownerId) throw new MemoryConflict();
  if (request?.memoryGeneration == null) return null;
  const fence = await permit(ownerId);

  if (!fence || fence.generation !== request.memoryGeneration) throw new MemoryConflict();

  return { ownerId, fence };
}

export async function assertRabbitHoleMemoryCurrent(memory?: RabbitHoleMemoryAccess | null) {
  if (memory && !(await memoryStillCurrent(memory.ownerId, memory.fence))) {
    throw new MemoryConflict();
  }
}

/** Budget reads can yield while consent changes. Recheck afterwards. SDK retries would
 * otherwise reuse the original prompt without running prepareStep a second time. */
export function guardedRabbitHoleHooks(
  hooks: ReturnType<typeof createLlmBudgetHooks>,
  memory?: RabbitHoleMemoryAccess | null
) {
  if (!memory) return hooks;

  return {
    ...hooks,
    maxRetries: 0,
    prepareStep: async () => {
      const step = await hooks.prepareStep();

      await assertRabbitHoleMemoryCurrent(memory);

      return step;
    },
  };
}

function surface(sessionId: string, nodeId: string | null) {
  const id = createHash("sha256")
    .update(JSON.stringify([sessionId, nodeId]))
    .digest("hex");

  return `rabbit-hole:${id}` as const;
}

// Bind everything used for automatic path reconstruction, retrieval and summary backfill.
// Normalize nullable columns the same way as nodeToRabbitHoleNodeRow.
function projection(node: RabbitHoleNode) {
  return [
    node.title?.trim() || null,
    node.userQuestion,
    node.summary?.trim() || null,
    node.articleHtml || null,
    node.keyTakeaways,
  ];
}

export async function stampRabbitHoleArticle(
  memory: RabbitHoleMemoryAccess | null,
  sessionId: string,
  node: RabbitHoleNode,
  isRoot = false
) {
  if (!memory?.fence.generation) return;
  const stamped = await stampDerivative(
    memory.ownerId,
    surface(sessionId, node.id),
    projection(node),
    memory.fence
  );

  if (!stamped) throw new MemoryConflict();

  // The browse projection has no node ID or article. Give that exact projection
  // its own stamp, so homepage classification never needs to fetch each article.
  if (isRoot) {
    const routed = await stampDerivative(
      memory.ownerId,
      surface(sessionId, null),
      [node.title, node.title, node.keyTakeaways.slice(0, 2).join(" • ")],
      memory.fence
    );

    if (!routed) throw new MemoryConflict();
  }
}

async function readGraphStamps(memory: RabbitHoleMemoryAccess, surfaces: string[]) {
  const { supabaseAdmin } = await import("@/lib/supabase/supabase-admin");
  const fingerprints = new Map<string, string>();

  // Bound the PostgREST URL even for a long exploration.
  for (let offset = 0; offset < surfaces.length; offset += 40) {
    const { data } = await supabaseAdmin
      .from("memory_derivative_versions")
      .select("surface,fingerprint")
      .eq("owner_id", memory.ownerId)
      .eq("generation", memory.fence.generation)
      .in("surface", surfaces.slice(offset, offset + 40))
      .throwOnError();

    for (const row of data) fingerprints.set(row.surface, row.fingerprint);
  }

  return fingerprints;
}

/** Keep saved research intact. Only this separate view feeds generated articles back
 * into future prompts. Path and root labels are independent, unversioned copies, so
 * reconstruct them from the exact verified article instead. */
export async function rabbitHolePromptHistory(
  session: RabbitHoleSession,
  nodeId: string,
  memory: RabbitHoleMemoryAccess | null,
  read = readGraphStamps
): Promise<RabbitHoleSession> {
  const nodesById: RabbitHoleSession["nodesById"] = {};
  const articles = Object.values(session.nodesById).filter(
    (node) => node.id !== nodeId && !!node.articleHtml?.trim()
  );

  if (memory && articles.length) {
    await assertRabbitHoleMemoryCurrent(memory);
    const keys = articles.map((node) => surface(session.sessionId, node.id));
    // Same legacy policy as eligibleDerivative: only an untouched account can
    // automatically reuse a projection that predates lifecycle versioning.
    const stamps = memory.fence.generation
      ? await read(memory, keys).catch(() => new Map<string, string>())
      : null;

    for (const [i, node] of articles.entries()) {
      const key = keys[i]!;

      if (!stamps || stamps.get(key) === fingerprint(memory.ownerId, key, projection(node))) {
        nodesById[node.id] = node;
      }
    }
    await assertRabbitHoleMemoryCurrent(memory);
  }

  const label = (id: string) => nodesById[id]?.title || nodesById[id]?.userQuestion || "";

  return {
    ...session,
    nodesById,
    rootQuestion: session.rootNodeId ? label(session.rootNodeId) : "",
    path: session.path.map((segment) => ({ ...segment, label: label(segment.nodeId) })),
  };
}

/** Even rootQuestion can be a generated headline. Only the exact stored browse
 * projection may participate in automatic routing after an invalidation. */
export async function eligibleRabbitHoleRoutes(
  memory: RabbitHoleMemoryAccess | null,
  rows: RabbitHoleRoutingSource[],
  read = readGraphStamps
) {
  if (!memory || !rows.length) return [];
  if (!memory.fence.generation) return rows;
  const keys = rows.map((row) => surface(row.sessionId, null));
  const stamps = await read(memory, keys).catch(() => new Map<string, string>());

  return rows.filter(({ rootQuestion, rootTitle, summary }, i) => {
    const key = keys[i]!;

    return stamps.get(key) === fingerprint(memory.ownerId, key, [rootQuestion, rootTitle, summary]);
  });
}
