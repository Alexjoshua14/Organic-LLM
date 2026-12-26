"use server";

import type { GenerationStep as GenerationStepType } from "@/lib/schemas/rabbitHoleSchemas";
import type { RabbitHoleSessionMetadata } from "@/app/rabbitholes/_lib/sessionStorage";
import type { Database } from "@/lib/supabase/types";
import type { SupabaseClient } from "@supabase/supabase-js";

import { mergeRabbitHoleBrowseMetadata } from "./rabbitHoleBrowseMetadata";
import { nodeToRabbitHoleNodeRow, rabbitHoleNodeTitleFromDb } from "./rabbitHoleNodeRow";

import { Result, SimpleResult } from "@/types";
import { RabbitHoleSession, RabbitHoleSessionSchema } from "@/lib/schemas/rabbitHoleSchemas";
import { supabaseServer } from "@/lib/supabase/server";
import { createLogger } from "@/lib/logger";
import { sanitizeRabbitHoleArticleHtml } from "@/lib/html/sanitize";
import { isUnixTimestamp } from "@/lib/utils";

const logger = createLogger("data/supabase/rabbitholes.ts");

const DEBUG_MODE = process.env.NODE_ENV === "development";

/**
 * List session metadata (index view)
 */
export async function getAllSessions(): Promise<Result<RabbitHoleSessionMetadata[]>> {
  const supabase = await supabaseServer();

  const { data: sessions, error: sessionsError } = await supabase
    .from("rabbit_hole_sessions")
    .select("session_id, root_question, created_at, updated_at")
    .order("updated_at", { ascending: false });

  if (sessionsError) {
    return {
      data: [],
      error: new Error(sessionsError?.message ?? "Error fetching sessions from Supabase"),
    };
  }

  if (!sessions || sessions.length === 0) {
    return { data: [], error: null };
  }

  const sessionIds = sessions.map((s) => s.session_id);

  // Fetch path segments to compute pathLength and locate root node IDs.
  const { data: pathSegments, error: pathError } = await supabase
    .from("rabbit_hole_path_segments")
    .select("session_id, node_id, position, label")
    .in("session_id", sessionIds);

  if (pathError) {
    return {
      data: [],
      error: new Error(pathError?.message ?? "Error fetching session path segments from Supabase"),
    };
  }

  const rootNodeIdBySession = new Map<string, string>();

  for (const seg of pathSegments ?? []) {
    if (seg.position === 0 && typeof seg.node_id === "string") {
      rootNodeIdBySession.set(seg.session_id, seg.node_id);
    }
  }

  const rootNodeIds = Array.from(rootNodeIdBySession.values());
  let rootNodes: { session_id: string; node_id: string; key_takeaways: unknown }[] | null = null;

  if (rootNodeIds.length > 0) {
    const { data, error: rootNodesError } = await supabase
      .from("rabbit_hole_nodes")
      .select("session_id, node_id, key_takeaways")
      .in("session_id", sessionIds)
      .in("node_id", rootNodeIds);

    if (rootNodesError) {
      return {
        data: [],
        error: new Error(
          rootNodesError?.message ?? "Error fetching root nodes from Supabase for session summaries"
        ),
      };
    }

    rootNodes = data ?? [];
  }

  const metadata = mergeRabbitHoleBrowseMetadata(sessions, pathSegments ?? [], rootNodes ?? []);

  return {
    data: metadata,
    error: null,
  };
}

/** Optional Supabase client for background/server-only paths (e.g. after()) where user JWT may be expired. */
export type RabbitHolesSupabaseClient = SupabaseClient;

/** A preview may arrive while the generation worker is writing the same node. */
export async function saveRabbitHoleNodePreview(
  sessionId: string,
  nodeId: string,
  preview: string
): Promise<void> {
  const supabase = await supabaseServer();
  const { error } = await supabase
    .from("rabbit_hole_nodes")
    .update({ preview })
    .eq("session_id", sessionId)
    .eq("node_id", nodeId);

  if (error) throw error;
}

/**
 * Advance generation_step for a session (or clear when toStep is null).
 * Uses conditional update so only one process can advance; returns { updated: true } only when the row was updated.
 */
export async function advanceGenerationStep(
  sessionId: string,
  nodeId: string,
  fromStep: GenerationStepType,
  toStep: GenerationStepType | null,
  client?: RabbitHolesSupabaseClient
): Promise<{ updated: boolean }> {
  const supabase = client ?? (await supabaseServer());

  const updatePayload =
    toStep === null
      ? {
          generating_node_id: null,
          generation_step: null,
          updated_at: new Date().toISOString(),
        }
      : {
          generation_step: toStep,
          updated_at: new Date().toISOString(),
        };

  const { data, error } = await supabase
    .from("rabbit_hole_sessions")
    .update(updatePayload)
    .eq("session_id", sessionId)
    .eq("generating_node_id", nodeId)
    .eq("generation_step", fromStep)
    .select("session_id")
    .maybeSingle();

  if (error) {
    logger.error("advanceGenerationStep", `Failed to advance step: ${error.message}`);
    throw error;
  }

  return { updated: data != null };
}

/**
 * Mark a node as the in-flight generation target so a later `after()` or resume
 * can advance `generation_step`. Safe to call with the admin client when the
 * user JWT is gone.
 */
export async function claimRabbitHoleGeneration(
  sessionId: string,
  nodeId: string,
  step: GenerationStepType,
  client?: RabbitHolesSupabaseClient
): Promise<void> {
  const supabase = client ?? (await supabaseServer());
  const { error } = await supabase
    .from("rabbit_hole_sessions")
    .update({
      generating_node_id: nodeId,
      generation_step: step,
      active_node_id: nodeId,
      updated_at: new Date().toISOString(),
    })
    .eq("session_id", sessionId);

  if (error) {
    logger.error("claimRabbitHoleGeneration", error.message);
    throw error;
  }
}

/**
 * Fetch a full session by ID
 */
export async function getSessionById(
  sessionId: string,
  client?: RabbitHolesSupabaseClient
): Promise<Result<RabbitHoleSession | null>> {
  return loadSession(sessionId, client);
}

export type RabbitHoleReadProjection =
  | { kind: "map" }
  | { kind: "outline" | "article" | "section" | "summary"; nodeId: string }
  | { kind: "sources"; nodeId: string; sourceId?: string };

/** Tool reads use the signed-in client and select only the parts this projection consumes. */
export async function getRabbitHoleReadSession(
  sessionId: string,
  projection: RabbitHoleReadProjection,
  client?: RabbitHolesSupabaseClient
): Promise<Result<RabbitHoleSession | null>> {
  return loadSession(sessionId, client, projection);
}

type Tables = Database["public"]["Tables"];
type NodeRow = Tables["rabbit_hole_nodes"]["Row"];
type SourceRow = Tables["rabbit_hole_sources"]["Row"];
type ReadNodeRow = Pick<NodeRow, "node_id" | "title" | "user_question"> & Partial<NodeRow>;
type ReadSourceRow = Pick<SourceRow, "node_id" | "source_id" | "title" | "url"> &
  Partial<SourceRow>;

async function loadSession(
  sessionId: string,
  client?: RabbitHolesSupabaseClient,
  projection?: RabbitHoleReadProjection
): Promise<Result<RabbitHoleSession | null>> {
  const supabase = client ?? (await supabaseServer());

  const { data: sessionRow, error: sessionError } = await supabase
    .from("rabbit_hole_sessions")
    .select(
      "session_id, root_question, active_node_id, generating_node_id, generation_step, created_at, updated_at, chat_thread_id"
    )
    .eq("session_id", sessionId)
    .single();

  if (sessionError) {
    return {
      data: null,
      error: new Error(sessionError?.message ?? "Error fetching session from Supabase"),
    };
  }

  if (!sessionRow) {
    return { data: null, error: null };
  }

  const kind = projection?.kind;
  const nodeId = projection && "nodeId" in projection ? projection.nodeId : undefined;
  const loadGraph = !kind || kind === "map" || kind === "outline" || kind === "article";
  const loadSources = !kind || kind === "article" || kind === "section" || kind === "sources";
  const loadBranches = !kind || kind === "article";
  const skipped = { data: [], error: null };

  const nodeColumns = (() => {
    switch (kind) {
      case "map":
      case "summary":
        return "node_id, user_question, title, key_takeaways, preview, summary";
      case "sources":
        return "node_id, user_question, title";
      case "section":
        return "node_id, user_question, title, article_html";
      case "outline":
        return "node_id, user_question, title, key_takeaways, article_html, created_at";
      case "article":
        return "node_id, user_question, title, key_takeaways, article_html, summary, created_at";
      default:
        return "node_id, raw_prompt, user_question, title, key_takeaways, article_html, preview, summary, created_at";
    }
  })();
  const nodes = supabase.from("rabbit_hole_nodes").select(nodeColumns).eq("session_id", sessionId);
  const sources = supabase
    .from("rabbit_hole_sources")
    .select(
      kind
        ? "node_id, source_id, title, url, snippet, published_date, author, highlights"
        : "node_id, source_id, title, url, favicon_url, snippet, published_date, author, highlights, analysis"
    )
    .eq("session_id", sessionId);
  const branches = supabase
    .from("rabbit_hole_branch_suggestions")
    .select("node_id, branch_id, label, short_description")
    .eq("session_id", sessionId);

  if (nodeId !== undefined) {
    nodes.eq("node_id", nodeId);
    sources.eq("node_id", nodeId);
    branches.eq("node_id", nodeId);
  }
  if (projection?.kind === "sources" && projection.sourceId !== undefined) {
    sources.eq("source_id", projection.sourceId);
  }

  const [pathRes, nodesRes, edgesRes, sourcesRes, branchesRes] = await Promise.all([
    loadGraph
      ? supabase
          .from("rabbit_hole_path_segments")
          .select("node_id, label, parent_node_id, position")
          .eq("session_id", sessionId)
          .order("position", { ascending: true })
      : skipped,
    nodes.overrideTypes<ReadNodeRow[], { merge: false }>(),
    loadGraph
      ? supabase
          .from("rabbit_hole_edges")
          .select("from_node_id, to_node_id, edge_type")
          .eq("session_id", sessionId)
      : skipped,
    loadSources ? sources.overrideTypes<ReadSourceRow[], { merge: false }>() : skipped,
    loadBranches ? branches : skipped,
  ]);

  const firstError =
    pathRes.error || nodesRes.error || edgesRes.error || sourcesRes.error || branchesRes.error;

  if (firstError) {
    return {
      data: null,
      error: new Error(firstError.message ?? "Error fetching session details from Supabase"),
    };
  }

  const path = (pathRes.data ?? []).map((seg) => ({
    nodeId: seg.node_id,
    label: seg.label,
    parentNodeId: seg.parent_node_id ?? null,
  }));

  const rootNodeId = path[0]?.nodeId ?? null;

  // Sources grouped by node
  const sourcesByNodeId = new Map<string, any[]>();

  for (const s of sourcesRes.data ?? []) {
    const arr = sourcesByNodeId.get(s.node_id) ?? [];

    arr.push({
      status: "none",
      id: s.source_id,
      title: s.title,
      url: s.url,
      faviconUrl: s.favicon_url ?? null,
      snippet: s.snippet ?? null,
      publishedDate: s.published_date ?? null,
      author: s.author ?? null,
      highlights: s.highlights ?? undefined,
      analysis: s.analysis ?? undefined,
    });
    sourcesByNodeId.set(s.node_id, arr);
  }

  // Branch suggestions grouped by node
  const branchesByNodeId = new Map<string, any[]>();

  for (const b of branchesRes.data ?? []) {
    const arr = branchesByNodeId.get(b.node_id) ?? [];

    arr.push({
      id: b.branch_id,
      label: b.label,
      shortDescription: b.short_description ?? undefined,
    });
    branchesByNodeId.set(b.node_id, arr);
  }

  const nodesById: RabbitHoleSession["nodesById"] = {};

  for (const node of nodesRes.data ?? []) {
    const { article_html: articleHtml, key_takeaways: keyTakeaways } = node;

    nodesById[node.node_id] = {
      id: node.node_id,
      rawPrompt: node.raw_prompt ?? "",
      userQuestion: node.user_question,
      title: rabbitHoleNodeTitleFromDb(node.title),
      refinedQuestion: null,
      preview: node.preview ?? null,
      summary: node.summary ?? null,
      keyTakeaways: Array.isArray(keyTakeaways) ? (keyTakeaways as string[]) : [],
      articleHtml: articleHtml ? await sanitizeRabbitHoleArticleHtml(articleHtml) : articleHtml,
      sources: sourcesByNodeId.get(node.node_id) ?? [],
      branchSuggestions: branchesByNodeId.get(node.node_id) ?? [],
      createdAt: typeof node.created_at === "string" ? node.created_at : new Date().toISOString(),
    };
  }

  const edges = (edgesRes.data ?? []).map((e) => ({
    from: e.from_node_id,
    to: e.to_node_id,
    type: e.edge_type ?? undefined,
  }));

  const assembled: RabbitHoleSession = {
    sessionId: sessionRow.session_id,
    rootQuestion: sessionRow.root_question,
    rootNodeId,
    path,
    nodesById,
    activeNodeId: sessionRow.active_node_id ?? rootNodeId,
    chatThreadId:
      "chat_thread_id" in sessionRow && typeof sessionRow.chat_thread_id === "string"
        ? sessionRow.chat_thread_id
        : undefined,
    generatingNodeId: sessionRow.generating_node_id ?? null,
    generationStep: (sessionRow.generation_step as RabbitHoleSession["generationStep"]) ?? null,
    edges,
    createdAt:
      typeof sessionRow.created_at === "string" ? sessionRow.created_at : new Date().toISOString(),
    updatedAt: typeof sessionRow.updated_at === "string" ? sessionRow.updated_at : undefined,
  };

  const validated = RabbitHoleSessionSchema.safeParse(assembled);

  if (!validated.success) {
    if (DEBUG_MODE) {
      logger.error(
        "getSessionById",
        `Failed to validate assembled session: ${validated.error.message}`
      );
    }

    return {
      data: null,
      error: new Error(validated.error.message ?? "Error validating assembled session"),
    };
  }

  return {
    data: validated.data,
    error: null,
  };
}

/**
 * Resolve session owner for server-side memory reads during generation (admin-safe).
 */
export async function getRabbitHoleSessionOwnerId(
  sessionId: string,
  client?: RabbitHolesSupabaseClient
): Promise<string | null> {
  const supabase = client ?? (await supabaseServer());

  const { data, error } = await supabase
    .from("rabbit_hole_sessions")
    .select("owner_id")
    .eq("session_id", sessionId)
    .maybeSingle();

  if (error) {
    logger.warn("getRabbitHoleSessionOwnerId", error.message);

    return null;
  }

  return data?.owner_id ?? null;
}

async function deserializeSession(serialized: string): Promise<RabbitHoleSession> {
  const parsed = RabbitHoleSessionSchema.safeParse(JSON.parse(serialized));

  if (!parsed.success) {
    logger.error("deserializeSession", `Failed to deserialize session: ${parsed.error.message}`);
    throw new Error(`Failed to deserialize session: ${parsed.error.message}`);
  }

  return parsed.data;
}

/**
 * Persist a session (upsert)
 */
export async function saveSession(
  serialized: string,
  client?: RabbitHolesSupabaseClient
): Promise<SimpleResult> {
  const supabase = client ?? (await supabaseServer());

  try {
    if (DEBUG_MODE) {
      logger.log(
        "saveSession",
        `Starting save operation. Serialized length: ${serialized.length} chars`
      );
    }

    if (DEBUG_MODE) {
      logger.log("saveSession", "Deserializing session");
    }
    const session = await deserializeSession(serialized);

    if (DEBUG_MODE) {
      logger.log(
        "saveSession",
        `Deserialized session with ${Object.keys(session.nodesById).length} nodes, ${session.path.length} path segments`
      );
    }

    // Upsert the main session
    if (DEBUG_MODE) {
      logger.log("saveSession", "Upserting main session");
    }

    // Convert timestamps to ISO strings if they're Unix timestamps
    const createdAt = isUnixTimestamp(session.createdAt)
      ? new Date(Number(session.createdAt)).toISOString()
      : session.createdAt;
    const updatedAt = session.updatedAt
      ? isUnixTimestamp(session.updatedAt)
        ? new Date(Number(session.updatedAt)).toISOString()
        : session.updatedAt
      : new Date().toISOString();

    let ownerId: string | undefined;

    if (client) {
      logger.log("saveSession", "Admin client: fetching session owner");
      const { data: existing } = await supabase
        .from("rabbit_hole_sessions")
        .select("owner_id")
        .eq("session_id", session.sessionId)
        .maybeSingle();

      ownerId = existing?.owner_id ?? undefined;
      logger.log(
        "saveSession",
        ownerId
          ? `Admin client: got owner_id, upserting session`
          : `Admin client: no existing row (owner_id missing), upsert may fail`
      );
    }

    const sessionRow: Record<string, unknown> = {
      session_id: session.sessionId,
      root_question: session.rootQuestion,
      active_node_id: session.activeNodeId,
      generating_node_id: session.generatingNodeId ?? null,
      created_at: createdAt,
      updated_at: updatedAt,
    };

    // Only write generation_step when the serialized session explicitly includes it.
    // This lets the orchestrator control generation_step via advanceGenerationStep
    // without saveSession accidentally overwriting it back to an older value.
    if (session.generationStep !== undefined) {
      sessionRow.generation_step = session.generationStep ?? null;
    }
    if (session.chatThreadId) {
      sessionRow.chat_thread_id = session.chatThreadId;
    }
    if (ownerId != null) {
      sessionRow.owner_id = ownerId;
    }

    const { error: sessionError } = await supabase.from("rabbit_hole_sessions").upsert(sessionRow, {
      onConflict: "session_id",
    });

    if (sessionError) {
      logger.error("saveSession", `Failed to upsert session: ${sessionError.message}`);

      return {
        ok: false,
        error: new Error(`Failed to save session: ${sessionError.message}`),
      };
    }
    if (DEBUG_MODE) {
      logger.log("saveSession", `Successfully upserted main session`);
    }

    // Upsert nodes (unique on session_id + node_id)
    const nodes = Object.values(session.nodesById).map((node) =>
      nodeToRabbitHoleNodeRow(node, session.sessionId)
    );

    if (nodes.length > 0) {
      if (DEBUG_MODE) {
        logger.log("saveSession", `Upserting ${nodes.length} nodes`);
      }
      const { error: nodesError } = await supabase
        .from("rabbit_hole_nodes")
        .upsert(nodes, { onConflict: "session_id,node_id" });

      if (nodesError) {
        logger.error("saveSession", `Failed to upsert nodes: ${nodesError.message}`);

        return {
          ok: false,
          error: new Error(`Failed to save nodes: ${nodesError.message}`),
        };
      }
      if (DEBUG_MODE) {
        logger.log("saveSession", `Successfully upserted ${nodes.length} nodes`);
      }
    } else {
      if (DEBUG_MODE) {
        logger.log("saveSession", "No nodes to upsert");
      }
    }

    // Upsert path segments (unique on session_id + node_id + position)
    const pathSegments = session.path.map((seg, index) => ({
      session_id: session.sessionId,
      node_id: seg.nodeId,
      label: seg.label,
      parent_node_id: seg.parentNodeId,
      position: index,
    }));

    if (pathSegments.length > 0) {
      if (DEBUG_MODE) {
        logger.log("saveSession", `Upserting ${pathSegments.length} path segments`);
      }
      const { error: pathError } = await supabase
        .from("rabbit_hole_path_segments")
        .upsert(pathSegments, { onConflict: "session_id,node_id,position" });

      if (pathError) {
        logger.error("saveSession", `Failed to upsert path segments: ${pathError.message}`);

        return {
          ok: false,
          error: new Error(`Failed to save path segments: ${pathError.message}`),
        };
      }
      if (DEBUG_MODE) {
        logger.log("saveSession", `Successfully upserted ${pathSegments.length} path segments`);
      }
    } else {
      if (DEBUG_MODE) {
        logger.log("saveSession", "No path segments to upsert");
      }
    }

    // Upsert edges (unique on session_id + from_node_id + to_node_id)
    if (session.edges && session.edges.length > 0) {
      const edges = session.edges.map((edge) => ({
        session_id: session.sessionId,
        from_node_id: edge.from,
        to_node_id: edge.to,
        edge_type: edge.type || null,
      }));

      if (DEBUG_MODE) {
        logger.log("saveSession", `Upserting ${edges.length} edges`);
      }
      const { error: edgesError } = await supabase
        .from("rabbit_hole_edges")
        .upsert(edges, { onConflict: "session_id,from_node_id,to_node_id" });

      if (edgesError) {
        logger.error("saveSession", `Failed to upsert edges: ${edgesError.message}`);

        return {
          ok: false,
          error: new Error(`Failed to save edges: ${edgesError.message}`),
        };
      }
      if (DEBUG_MODE) {
        logger.log("saveSession", `Successfully upserted ${edges.length} edges`);
      }
    } else {
      if (DEBUG_MODE) {
        logger.log("saveSession", "No edges to upsert");
      }
    }

    // Upsert sources (unique on session_id + node_id + source_id)
    const sources = [];

    for (const node of Object.values(session.nodesById)) {
      if (node.sources && node.sources.length > 0) {
        for (const source of node.sources) {
          sources.push({
            session_id: session.sessionId,
            node_id: node.id,
            source_id: source.id,
            title: source.title,
            url: source.url,
            favicon_url: source.faviconUrl || null,
            snippet: source.snippet || null,
            published_date: source.publishedDate || null,
            author: source.author || null,
            highlights: source.highlights || null,
            analysis: source.analysis ? JSON.parse(JSON.stringify(source.analysis)) : null,
          });
        }
      }
    }

    if (sources.length > 0) {
      if (DEBUG_MODE) {
        logger.log("saveSession", `Upserting ${sources.length} sources`);
      }
      const { error: sourcesError } = await supabase
        .from("rabbit_hole_sources")
        .upsert(sources, { onConflict: "session_id,node_id,source_id" });

      if (sourcesError) {
        logger.error("saveSession", `Failed to upsert sources: ${sourcesError.message}`);

        return {
          ok: false,
          error: new Error(`Failed to save sources: ${sourcesError.message}`),
        };
      }
      if (DEBUG_MODE) {
        logger.log("saveSession", `Successfully upserted ${sources.length} sources`);
      }
    } else {
      if (DEBUG_MODE) {
        logger.log("saveSession", "No sources to upsert");
      }
    }

    // Upsert branch suggestions (unique on session_id + node_id + branch_id)
    const branchSuggestions = [];

    for (const node of Object.values(session.nodesById)) {
      if (node.branchSuggestions && node.branchSuggestions.length > 0) {
        for (const branch of node.branchSuggestions) {
          branchSuggestions.push({
            session_id: session.sessionId,
            node_id: node.id,
            branch_id: branch.id,
            label: branch.label,
            short_description: branch.shortDescription || null,
          });
        }
      }
    }

    if (branchSuggestions.length > 0) {
      if (DEBUG_MODE) {
        logger.log("saveSession", `Upserting ${branchSuggestions.length} branch suggestions`);
      }
      const { error: branchesError } = await supabase
        .from("rabbit_hole_branch_suggestions")
        .upsert(branchSuggestions, {
          onConflict: "session_id,node_id,branch_id",
        });

      if (branchesError) {
        logger.error(
          "saveSession",
          `Failed to upsert branch suggestions: ${branchesError.message}`
        );

        return {
          ok: false,
          error: new Error(`Failed to save branch suggestions: ${branchesError.message}`),
        };
      }
      if (DEBUG_MODE) {
        logger.log(
          "saveSession",
          `Successfully upserted ${branchSuggestions.length} branch suggestions`
        );
      }
    } else {
      if (DEBUG_MODE) {
        logger.log("saveSession", "No branch suggestions to upsert");
      }
    }

    if (DEBUG_MODE) {
      logger.log("saveSession", "Successfully saved session");
    }

    return {
      ok: true,
      error: null,
    };
  } catch (error) {
    logger.error(
      "saveSession",
      `Unexpected error saving session: ${error instanceof Error ? error.message : String(error)}`
    );

    return {
      ok: false,
      error: error instanceof Error ? error : new Error("Unknown error saving session"),
    };
  }
}

/**
 * Delete a session by ID
 */
export async function deleteSession(sessionId: string): Promise<SimpleResult> {
  const supabase = await supabaseServer();

  const { error } = await supabase
    .from("rabbit_hole_sessions")
    .delete()
    .eq("session_id", sessionId);

  if (error) {
    return {
      ok: false,
      error: new Error(error?.message ?? "Error deleting session from Supabase"),
    };
  }

  return {
    ok: true,
    error: null,
  };
}

/** Node fields a keyword search needs. Deliberately excludes `article_html`, the heavy column. */
export type RabbitHoleNodeSearchRow = {
  sessionId: string;
  nodeId: string;
  title: string | null;
  userQuestion: string;
  keyTakeaways: string[];
  summary: string | null;
};

/**
 * Light node rows for the given sessions, for keyword search. Scoping comes from the caller
 * passing only session ids it already listed through the user's own client.
 */
export async function getRabbitHoleNodeSearchRows(
  sessionIds: string[],
  client?: RabbitHolesSupabaseClient
): Promise<Result<RabbitHoleNodeSearchRow[]>> {
  if (sessionIds.length === 0) return { data: [], error: null };

  const supabase = client ?? (await supabaseServer());

  const { data, error } = await supabase
    .from("rabbit_hole_nodes")
    .select("session_id, node_id, title, user_question, key_takeaways, summary")
    .in("session_id", sessionIds);

  if (error) {
    return {
      data: null,
      error: new Error(error.message ?? "Error fetching rabbit hole nodes from Supabase"),
    };
  }

  return {
    data: (data ?? []).map((row) => ({
      sessionId: row.session_id,
      nodeId: row.node_id,
      title: rabbitHoleNodeTitleFromDb(row.title) ?? null,
      userQuestion: row.user_question ?? "",
      keyTakeaways: Array.isArray(row.key_takeaways) ? (row.key_takeaways as string[]) : [],
      summary: row.summary ?? null,
    })),
    error: null,
  };
}
