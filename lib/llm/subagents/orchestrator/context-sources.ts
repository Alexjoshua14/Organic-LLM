/**
 * The user's saved memories, rabbit holes and Strata pages as dispatch context. Bound to one
 * owner on the server: a ref or id supplied by the model is read only if that owner holds it, and
 * someone else's reads the same as a missing one.
 */
import type { SubagentMemoryAccess } from "../threads/memory-context";
import type { RabbitHoleToolsetDeps } from "@/lib/llm/rabbit-hole-toolset/deps";
import type { MemoryItemType } from "@/lib/schemas/memory";
import type { RabbitHoleNode } from "@/lib/schemas/rabbitHoleSchemas";
import type { StrataPage, StrataPageWithSections } from "@/lib/schemas/strata";

import { memoryIsCurrent } from "../threads/memory-context";

import { loadOwnedSession } from "@/lib/llm/rabbit-hole-toolset/access";
import { searchRabbitHoles } from "@/lib/llm/rabbit-hole-toolset/search";
import { articleHtmlToText, nodeDisplayTitle } from "@/lib/llm/rabbit-hole-toolset/shape";
import { ARCADIA_MEMORY_MIN_SCORE, selectMemoriesForPrompt } from "@/lib/memory/memory-relevance";

export const CONTEXT_SOURCE_KINDS = ["memory", "rabbit_hole", "strata"] as const;

export type ContextSourceKind = (typeof CONTEXT_SOURCE_KINDS)[number];

export const CONTEXT_REF_PREFIX: Record<ContextSourceKind, string> = {
  memory: "memory",
  rabbit_hole: "rabbithole",
  strata: "strata",
};

/** Most memories added to a dispatch without being asked for. */
export const AUTO_MEMORY_LIMIT = 3;
const SEARCH_LIMIT = 8;
/** Candidates fetched before the relevance floor is applied. */
const MEMORY_OVERFETCH = 12;
const PREVIEW_CHARS = 200;
const MEMORY_QUERY_CHARS = 2_000;

export type ContextSourceHit = { ref: string; title: string; preview: string };
export type ContextSourceDocument = { ref: string; title: string; text: string };

type Outcome<T> = ({ ok: true } & T) | { ok: false; error: string };

export type ContextSources = {
  search(kind: ContextSourceKind, query: string): Promise<Outcome<{ hits: ContextSourceHit[] }>>;
  read(ref: string): Promise<Outcome<{ document: ContextSourceDocument }>>;
  /** Memories relevant enough to add to an assignment unprompted. */
  relevantMemories(
    query: string
  ): Promise<Outcome<{ memories: ContextSourceDocument[]; belowRelevance: number }>>;
};

/** Every loader is already scoped to, or checked against, the owner. */
export type ContextSourceLoaders = {
  searchMemories(query: string, limit: number): Promise<Outcome<{ results: MemoryItemType[] }>>;
  listMemories(): Promise<Outcome<{ results: MemoryItemType[] }>>;
  rabbitHoles: () => Promise<
    Pick<
      RabbitHoleToolsetDeps,
      "listSessions" | "getNodeSearchRows" | "getSession" | "getSessionOwnerId"
    >
  >;
  listStrataPages(): Promise<StrataPage[]>;
  getStrataPage(pageId: string): Promise<StrataPageWithSections | null>;
};

export function parseContextRef(
  ref: string
): { kind: ContextSourceKind; target: string; ref: string } | null {
  const trimmed = ref.trim();
  const match = /^(memory|rabbithole|strata):(.+)$/i.exec(trimmed);

  if (!match) return null;
  const prefix = match[1]!.toLowerCase();
  const kind = CONTEXT_SOURCE_KINDS.find((candidate) => CONTEXT_REF_PREFIX[candidate] === prefix)!;
  const target = match[2]!.trim();

  return target ? { kind, target, ref: `${prefix}:${target}` } : null;
}

const excerpt = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim();

  return flat.length > PREVIEW_CHARS ? `${flat.slice(0, PREVIEW_CHARS - 1)}…` : flat;
};

function memoryDocument(memory: MemoryItemType): ContextSourceDocument {
  return { ref: `memory:${memory.id}`, title: "Saved memory", text: memory.memory };
}

function formatNode(node: RabbitHoleNode): string {
  const takeaways = node.keyTakeaways.map((takeaway) => `- ${takeaway}`).join("\n");

  return [
    `## ${nodeDisplayTitle(node)} (node ${node.id})`,
    node.refinedQuestion ?? node.userQuestion,
    takeaways ? `Key takeaways:\n${takeaways}` : "",
    node.articleHtml ? articleHtmlToText(node.articleHtml) : (node.summary ?? ""),
    node.sources?.length
      ? `Sources:\n${node.sources.map((source) => `- ${source.title} (${source.url})`).join("\n")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function createContextSources(
  ownerId: string,
  loaders: ContextSourceLoaders
): ContextSources {
  const notFound = (ref: string) => ({
    ok: false as const,
    error: `Nothing of yours is saved at ${ref}.`,
  });
  const unreadable = (what: string) => ({
    ok: false as const,
    error: `Could not read ${what} right now.`,
  });

  async function searchMemory(query: string) {
    const found = await loaders.searchMemories(
      query.slice(0, MEMORY_QUERY_CHARS),
      MEMORY_OVERFETCH
    );

    if (!found.ok) return found;

    return {
      ok: true as const,
      results: found.results,
      relevant: selectMemoriesForPrompt(found.results, {
        maxIncluded: SEARCH_LIMIT,
        minScore: ARCADIA_MEMORY_MIN_SCORE,
      }),
    };
  }

  async function search(
    kind: ContextSourceKind,
    query: string
  ): Promise<Outcome<{ hits: ContextSourceHit[] }>> {
    if (kind === "memory") {
      const found = await searchMemory(query);

      return found.ok
        ? {
            ok: true,
            hits: found.relevant.map((memory) => ({
              ref: `memory:${memory.id}`,
              title: "Saved memory",
              preview: excerpt(memory.memory),
            })),
          }
        : found;
    }

    if (kind === "rabbit_hole") {
      const deps = await loaders.rabbitHoles();
      const sessions = await deps.listSessions();

      if (sessions.error || !sessions.data) return unreadable("rabbit holes");
      const rows = await deps.getNodeSearchRows(sessions.data.map((session) => session.sessionId));

      if (rows.error || !rows.data) return unreadable("rabbit holes");

      return {
        ok: true,
        hits: searchRabbitHoles({
          query,
          sessions: sessions.data,
          nodeRows: rows.data,
          limit: SEARCH_LIMIT,
        }).map((hit) => ({
          ref: `rabbithole:${hit.sessionId}`,
          title: hit.title,
          preview: excerpt(
            [
              hit.description,
              ...hit.matchingNodes.map((node) => `rabbithole:${hit.sessionId}/${node.nodeId}`),
            ].join(" · ")
          ),
        })),
      };
    }

    const wanted = query.trim().toLowerCase();
    const pages = (await loaders.listStrataPages()).filter(
      (page) => page.owner_id === ownerId && page.title.toLowerCase().includes(wanted)
    );

    return {
      ok: true,
      hits: pages.slice(0, SEARCH_LIMIT).map((page) => ({
        ref: `strata:${page.id}`,
        title: page.title,
        preview: `Updated ${page.updated_at}`,
      })),
    };
  }

  async function read(ref: string): Promise<Outcome<{ document: ContextSourceDocument }>> {
    const parsed = parseContextRef(ref);

    if (!parsed) {
      return {
        ok: false,
        error: `"${ref}" isn't a memory:, rabbithole:<session>[/<node>] or strata: ref.`,
      };
    }

    if (parsed.kind === "memory") {
      const all = await loaders.listMemories();

      if (!all.ok) return unreadable("memories");
      const memory = all.results.find((candidate) => candidate.id === parsed.target);

      return memory ? { ok: true, document: memoryDocument(memory) } : notFound(parsed.ref);
    }

    if (parsed.kind === "rabbit_hole") {
      const [sessionId = "", nodeId] = parsed.target.split("/");
      const owned = await loadOwnedSession(await loaders.rabbitHoles(), ownerId, sessionId);

      if (!owned.ok) return notFound(parsed.ref);
      const { session } = owned;
      const nodes = nodeId
        ? [session.nodesById[nodeId]].filter((node) => node !== undefined)
        : Object.values(session.nodesById);

      if (nodeId && nodes.length === 0) return notFound(parsed.ref);
      const title = nodeId ? nodeDisplayTitle(nodes[0]!) : session.rootQuestion;

      return {
        ok: true,
        document: {
          ref: parsed.ref,
          title,
          text: [`# Rabbit hole: ${session.rootQuestion}`, ...nodes.map(formatNode)].join("\n\n"),
        },
      };
    }

    const bundle = await loaders.getStrataPage(parsed.target);

    if (!bundle || bundle.page.owner_id !== ownerId) return notFound(parsed.ref);
    const sections = (["raw_text", "refined_text", "elaborated"] as const)
      .map((key) => [key, bundle.sections[key]?.content.trim()] as const)
      .filter(([, content]) => content)
      .map(([key, content]) => `## ${key.replace("_", " ")}\n\n${content}`);

    return {
      ok: true,
      document: {
        ref: parsed.ref,
        title: bundle.page.title,
        text: [`# Strata page: ${bundle.page.title}`, ...sections].join("\n\n"),
      },
    };
  }

  /** A thrown loader (network, decryption) is a refusal, not a failed turn. */
  const guarded = <A extends unknown[], T>(fn: (...args: A) => Promise<Outcome<T>>) => {
    return async (...args: A): Promise<Outcome<T>> => {
      try {
        return await fn(...args);
      } catch {
        return unreadable("that source");
      }
    };
  };

  return {
    search: guarded(search),
    read: guarded(read),
    relevantMemories: guarded(async (query: string) => {
      const found = await searchMemory(query);

      if (!found.ok) return found;

      return {
        ok: true as const,
        memories: found.relevant.slice(0, AUTO_MEMORY_LIMIT).map(memoryDocument),
        belowRelevance: found.results.length - found.relevant.length,
      };
    }),
  };
}

/** Keep non-memory sources available when a turn loses memory authorization. */
export function withMemoryAccess(
  sources: ContextSources,
  access?: SubagentMemoryAccess
): ContextSources {
  async function checked<T>(read: () => Promise<Outcome<T>>): Promise<Outcome<T>> {
    const denied = { ok: false as const, error: "Saved memory is unavailable or has changed." };

    if (!(await memoryIsCurrent(access))) return denied;
    const result = await read();

    return (await memoryIsCurrent(access)) ? result : denied;
  }

  return {
    read: (ref) =>
      parseContextRef(ref)?.kind === "memory"
        ? checked(() => sources.read(ref))
        : sources.read(ref),
    search: (kind, query) =>
      kind === "memory" ? checked(() => sources.search(kind, query)) : sources.search(kind, query),
    relevantMemories: (query) => checked(() => sources.relevantMemories(query)),
  };
}
