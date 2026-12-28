import type { RabbitHoleToolsetDeps } from "./deps";

import { tool } from "ai";
import { z } from "zod";

import { gateResponseSize, loadOwnedSession } from "./access";
import { sectionSourceLinks, shapeNodeSources } from "./evidence";
import { searchRabbitHoles } from "./search";
import {
  articleHtmlToText,
  findArticleSection,
  nodeDisplayTitle,
  parseArticleSections,
  RABBIT_HOLE_DETAIL_LEVELS,
  rabbitHoleSessionUrl,
  shapeRabbitHoleNode,
  shapeRabbitHoleSession,
} from "./shape";

import { RABBIT_HOLE_UNTITLED } from "@/lib/rabbit-holes/constants";

export const LIST_RABBIT_HOLES_TOOL_NAME = "list_rabbit_holes";
export const SEARCH_RABBIT_HOLES_TOOL_NAME = "search_rabbit_holes";
export const GET_RABBIT_HOLE_TOOL_NAME = "get_rabbit_hole";
export const GET_RABBIT_HOLE_NODE_TOOL_NAME = "get_rabbit_hole_node";
export const GET_RABBIT_HOLE_NODE_SECTION_TOOL_NAME = "get_rabbit_hole_node_section";

const detailSchema = z
  .enum(RABBIT_HOLE_DETAIL_LEVELS)
  .default("high_level")
  .describe(
    'How much to return. "high_level": identity and structure. "overview": adds key takeaways. "detailed": includes full article text, sources and branch suggestions.'
  );

const sessionIdSchema = z
  .uuid()
  .describe("A rabbit hole session id, from list_rabbit_holes or search_rabbit_holes.");
const nodeIdSchema = z
  .string()
  .min(1)
  .describe(
    "Copy the exact nodeId from the session map or prior tool output. A title, sourceId or sectionId is not a nodeId."
  );

const UNREADABLE = "Could not read rabbit holes right now.";

/**
 * Read category of the rabbit hole toolset. Every tool is scoped to `sbUserId`, and every
 * session id the model supplies is ownership-checked before anything is returned.
 */
export function createRabbitHoleReadTools({
  sbUserId,
  deps,
}: {
  sbUserId: string;
  deps: RabbitHoleToolsetDeps;
}) {
  const list_rabbit_holes = tool({
    description:
      "List the user's rabbit hole sessions (newest first) — a session browser. Returns id, title, description, dates and node count for each. Use this to see what exists; use search_rabbit_holes when you are looking for a topic.",
    inputSchema: z.object({
      limit: z.number().int().min(1).max(100).optional().default(30),
    }),
    execute: async ({ limit }) => {
      const res = await deps.listSessions();

      if (res.error || !res.data) return { ok: false as const, error: UNREADABLE };

      return {
        ok: true as const,
        totalCount: res.data.length,
        sessions: res.data.slice(0, limit).map((s) => ({
          sessionId: s.sessionId,
          title: s.rootTitle?.trim() || s.rootQuestion.trim() || RABBIT_HOLE_UNTITLED,
          description: s.summary ?? s.rootQuestion,
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
          nodeCount: s.pathLength,
          url: rabbitHoleSessionUrl(s.sessionId),
        })),
      };
    },
  });

  const search_rabbit_holes = tool({
    description:
      "Keyword search across the user's rabbit holes (session titles and questions, node titles, questions, key takeaways, summaries). Returns ranked sessions with the nodes that matched. Use short topical keywords, not a sentence. Run this before creating a rabbit hole, to find an existing one to extend.",
    inputSchema: z.object({
      query: z.string().min(1).describe("A few topical keywords, e.g. 'python heapq'."),
      limit: z.number().int().min(1).max(20).optional().default(8),
    }),
    execute: async ({ query, limit }) => {
      const sessionsRes = await deps.listSessions();

      if (sessionsRes.error || !sessionsRes.data) return { ok: false as const, error: UNREADABLE };

      const rowsRes = await deps.getNodeSearchRows(sessionsRes.data.map((s) => s.sessionId));

      if (rowsRes.error || !rowsRes.data) return { ok: false as const, error: UNREADABLE };

      const results = searchRabbitHoles({
        query,
        sessions: sessionsRes.data,
        nodeRows: rowsRes.data,
        limit,
      }).map((hit) => ({ ...hit, url: rabbitHoleSessionUrl(hit.sessionId) }));

      return { ok: true as const, query, resultCount: results.length, results };
    },
  });

  const get_rabbit_hole = tool({
    description:
      "Get one rabbit hole session by id. Start with high_level: the root question and branch map with node ids, titles, parents and short orientation. Use overview for key takeaways across nodes, or detailed for the whole session's content.",
    inputSchema: z.object({ sessionId: sessionIdSchema, detail: detailSchema }),
    execute: async ({ sessionId, detail }) => {
      const owned = await loadOwnedSession(
        deps,
        sbUserId,
        sessionId,
        detail === "detailed" ? undefined : { kind: "map" }
      );

      if (!owned.ok) return owned;

      const gated = gateResponseSize(shapeRabbitHoleSession(owned.session, detail));

      return gated.ok ? { ok: true as const, ...gated.payload } : gated;
    },
  });

  const get_rabbit_hole_node = tool({
    description:
      "Get one node by session id and node id. With view omitted, high_level gives the outline, overview adds takeaways, and detailed includes the whole article. Use view summary for stored summary and takeaways, or view sources for source ids, URLs and any captured passages. Read a section by id or index from the outline.",
    inputSchema: z.object({
      sessionId: sessionIdSchema,
      nodeId: nodeIdSchema,
      detail: detailSchema,
      view: z.enum(["summary", "sources"]).optional(),
      sourceId: z
        .string()
        .min(1)
        .optional()
        .describe("With view sources, select one exact source id."),
    }),
    execute: async ({ sessionId, nodeId, detail, view, sourceId }) => {
      const projection =
        view === "sources"
          ? ({ kind: view, nodeId, sourceId } as const)
          : ({ kind: view ?? (detail === "detailed" ? "article" : "outline"), nodeId } as const);
      const owned = await loadOwnedSession(deps, sbUserId, sessionId, projection);

      if (!owned.ok) return owned;

      const node = Object.hasOwn(owned.session.nodesById, nodeId)
        ? owned.session.nodesById[nodeId]
        : undefined;

      if (!node) {
        return {
          ok: false as const,
          error: `Node not found in this rabbit hole. Use get_rabbit_hole to list its nodes.`,
        };
      }

      const identity = { sessionId, nodeId, title: nodeDisplayTitle(node) };
      const sources = view === "sources" ? shapeNodeSources(node, sourceId) : [];

      if (view === "sources" && sourceId !== undefined && sources.length === 0) {
        return { ok: false as const, error: "Source not found in this article." };
      }

      const payload =
        view === "sources"
          ? { ...identity, view, sources }
          : view === "summary"
            ? {
                ...identity,
                view,
                userQuestion: node.userQuestion,
                summary: node.summary?.trim() || null,
                preview: node.summary?.trim() ? null : node.preview?.trim() || null,
                keyTakeaways: node.keyTakeaways,
              }
            : shapeRabbitHoleNode(owned.session, node, detail);
      const gated = gateResponseSize(payload);

      return gated.ok ? { ok: true as const, ...gated.payload } : gated;
    },
  });

  const get_rabbit_hole_node_section = tool({
    description:
      "Get the text and inline source links of one article section. Pass an exact sectionId (or sectionIndex for legacy sections) from get_rabbit_hole_node's outline. A source link alone does not confirm an article assertion.",
    inputSchema: z.object({
      sessionId: sessionIdSchema,
      nodeId: nodeIdSchema,
      sectionIndex: z.number().int().min(0).optional(),
      sectionId: z
        .string()
        .min(1)
        .optional()
        .describe("Copy the exact section id from the outline. Do not derive it from the heading."),
    }),
    execute: async ({ sessionId, nodeId, sectionIndex, sectionId }) => {
      if (sectionIndex === undefined && sectionId === undefined) {
        return { ok: false as const, error: "Pass sectionIndex or sectionId." };
      }

      const owned = await loadOwnedSession(deps, sbUserId, sessionId, { kind: "section", nodeId });

      if (!owned.ok) return owned;

      const node = Object.hasOwn(owned.session.nodesById, nodeId)
        ? owned.session.nodesById[nodeId]
        : undefined;

      if (!node) {
        return {
          ok: false as const,
          error: `Node not found in this rabbit hole. Use get_rabbit_hole to list its nodes.`,
        };
      }

      const sections = parseArticleSections(node.articleHtml, node.title ?? node.userQuestion);
      const section = findArticleSection(sections, { sectionIndex, sectionId });

      if (!section) {
        return {
          ok: false as const,
          error: sections.length
            ? `Section not found. This node has sections 0–${sections.length - 1}.`
            : "This node has no article content yet.",
        };
      }

      const gated = gateResponseSize({
        sessionId,
        nodeId,
        totalSections: sections.length,
        section: {
          index: section.index,
          id: section.id,
          heading: section.heading,
          text: articleHtmlToText(section.html),
          sourceLinks: sectionSourceLinks(section.html, node),
        },
      });

      return gated.ok ? { ok: true as const, ...gated.payload } : gated;
    },
  });

  return {
    list_rabbit_holes,
    search_rabbit_holes,
    get_rabbit_hole,
    get_rabbit_hole_node,
    get_rabbit_hole_node_section,
  };
}
