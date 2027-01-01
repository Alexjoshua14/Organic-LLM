import { z } from "zod";

import { isEmbeddableStageUrl } from "./web-url";
import { StagePresentationSchema, StageViewCommandSchema } from "./view-schema";

import { ContinuitySelectionSchema, ContinuitySourceSchema } from "@/lib/continuity/schema";
import { ChatEffortLevelSchema } from "@/lib/schemas/chat-effort";
import { isStrataBlockType, type StrataBlock } from "@/lib/schemas/gen-ui/strata-page";
import { GenUIBlockSchema } from "@/lib/schemas/gen-ui";
import { RecipeCardBlockSchema } from "@/lib/schemas/gen-ui/recipe-card";

export const STAGE_SIZE = 32;
// The grid covers the whole Stage, including the response and composer.
export const STAGE_HEADER_RECT = { x: 0, y: 0, w: 32, h: 3 } as const;
export const STAGE_CONTENT_RECT = { x: 8, y: 4, w: 24, h: 18 } as const;
export const STAGE_RESPONSE_RECT = { x: 4, y: 23, w: 24, h: 5 } as const;
export const STAGE_COMPOSER_RECT = { x: 4, y: 29, w: 24, h: 3 } as const;
export const STAGE_AGENT_RECT = { x: 0, y: 5, w: 7, h: 8 } as const;
export const STAGE_MAX_WIDGETS = 48;
export const STAGE_MAX_PENDING_DESIGNS = 8;
export const STAGE_MAX_SUBAGENTS = 2;
export const STAGE_SUBAGENT_RECT = { x: 0, y: 14, w: 7, h: 8 } as const;
export const STAGE_CHILD_RECTS = [
  { x: 0, y: 14, w: 3, h: 8 },
  { x: 4, y: 14, w: 3, h: 8 },
] as const;

export const StageRectSchema = z
  .object({
    x: z.number().int().min(0).max(31),
    y: z.number().int().min(0).max(31),
    w: z.number().int().min(1).max(32),
    h: z.number().int().min(1).max(32),
  })
  .strict()
  .refine(({ x, y, w, h }) => x + w <= STAGE_SIZE && y + h <= STAGE_SIZE);

const base = {
  id: z.string().uuid(),
  title: z.string().trim().min(1).max(100),
  rect: StageRectSchema,
  // `rect` owns the combined workspace. Other tabs have independent saved cells.
  layouts: z
    .object({ author: StageRectSchema.optional(), piece: StageRectSchema.optional() })
    .strict()
    .optional(),
  source: z.object({ id: z.string().uuid(), name: z.string().max(40) }).optional(),
};

export const STAGE_MAX_COLLECTION_ITEMS = 40;
export const STAGE_MAX_RECALL_ITEMS = 8;

// A collection is a living list the central agent files thoughts into; the user curates it in place.
export const StageCollectionItemSchema = z
  .object({
    id: z.string().uuid(),
    text: z.string().trim().min(1).max(500),
    at: z.string().datetime(),
    done: z.boolean().optional(),
  })
  .strict();
export type StageCollectionItem = z.infer<typeof StageCollectionItemSchema>;

export const StageRecallItemSchema = z
  .object({ text: z.string().max(600), at: z.string().max(40).nullable() })
  .strict();

export const StageWidgetSchema = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("note"), text: z.string().max(4000) }).strict(),
  z.object({ ...base, kind: z.literal("mermaid"), code: z.string().max(8000) }).strict(),
  z.object({ ...base, kind: z.literal("recipe"), recipe: RecipeCardBlockSchema }).strict(),
  // Any chat gen-ui block (research, answer, comparison, plan, audio, shopping, restaurant, diff…).
  z.object({ ...base, kind: z.literal("block"), block: GenUIBlockSchema }).strict(),
  z
    .object({
      ...base,
      kind: z.literal("web"),
      url: z.string().max(2000).refine(isEmbeddableStageUrl, "A public https URL is required"),
    })
    .strict(),
  z.object({ ...base, kind: z.literal("chat"), threadId: z.string().uuid() }).strict(),
  z
    .object({
      ...base,
      kind: z.literal("collection"),
      items: z.array(StageCollectionItemSchema).max(STAGE_MAX_COLLECTION_ITEMS),
    })
    .strict(),
  z
    .object({
      ...base,
      kind: z.literal("recall"),
      query: z.string().max(300),
      at: z.string().datetime(),
      items: z.array(StageRecallItemSchema).max(STAGE_MAX_RECALL_ITEMS),
    })
    .strict(),
]);
export type StageWidget = z.infer<typeof StageWidgetSchema>;
export type StageRect = z.infer<typeof StageRectSchema>;

type BlockWidget = Extract<StageWidget, { kind: "block" }>;

export function isStrataWidget(
  widget: StageWidget
): widget is BlockWidget & { block: StrataBlock } {
  return widget.kind === "block" && isStrataBlockType(widget.block.type);
}

export const StageMessageSchema = z
  .object({
    contextBinding: ContinuitySelectionSchema.extend({
      source: ContinuitySourceSchema.nullable(),
    }).optional(),
    id: z.string().uuid(),
    role: z.enum(["user", "assistant"]),
    text: z.string().max(8000),
    author: z
      .object({ id: z.string().uuid(), name: z.string().max(40), kind: z.literal("subagent") })
      .optional(),
  })
  .strict();

export const StageDesignSchema = z
  .object({
    id: z.string().uuid(),
    status: z.enum(["working", "canceling", "failed"]),
    phase: z.enum(["queued", "working"]).optional(),
    slot: z.number().int().min(0).max(1).optional(),
    startedAt: z.string().datetime(),
    brief: z.string().max(2000),
    error: z.string().max(200).optional(),
  })
  .strict();

/** Locked roster id for Mira; Stage workers with this id get her Ergon toolbelt. */
export const STAGE_MIRA_AGENT_ID = "agent-planner" as const;

export const StageSubagentAssignmentSchema = z
  .object({
    name: z.string().trim().min(1).max(40),
    goal: z.string().trim().min(1).max(2000),
    /** When `agent-planner`, the worker is Mira with Ergon MCP tools. */
    agentId: z.literal(STAGE_MIRA_AGENT_ID).optional(),
    /**
     * `arcadia` = child thread under the shared Arcadia multitask runtime (prompt-cache
     * strands). Stage Redis workers must not also run these.
     */
    backend: z.enum(["stage", "arcadia"]).optional(),
  })
  .strict();
export const StageSubagentSchema = StageSubagentAssignmentSchema.extend({
  id: z.string().uuid(),
  status: z.enum(["queued", "working", "canceling", "done", "canceled", "failed"]),
  startedAt: z.string().datetime(),
  result: z.string().max(6000).nullable(),
  slot: z.number().int().min(0).max(1).optional(),
  memory: z.boolean().default(false),
  webSearch: z.boolean().default(false),
});
export type StageSubagent = z.infer<typeof StageSubagentSchema>;
export type StageSubagentAssignment = z.infer<typeof StageSubagentAssignmentSchema>;
export function stageSubagentActive(agent: StageSubagent): boolean {
  return agent.status === "queued" || agent.status === "working" || agent.status === "canceling";
}

/** Mira on Stage: explicit agentId, or a worker named Mira (case-insensitive). */
export function isStageMiraSubagent(
  agent: Pick<StageSubagentAssignment, "name" | "agentId">
): boolean {
  return agent.agentId === STAGE_MIRA_AGENT_ID || /^mira$/i.test(agent.name.trim());
}

export const StageStateSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    updatedAt: z.string().datetime(),
    subagents: z.array(StageSubagentSchema).max(STAGE_MAX_SUBAGENTS).optional(),
    widgets: z.array(StageWidgetSchema).max(STAGE_MAX_WIDGETS),
    messages: z.array(StageMessageSchema).max(24),
    summary: z.string().max(6000),
    viewCommand: StageViewCommandSchema.optional(),
    presentation: StagePresentationSchema.optional(),
    lastModel: z.string().max(100).nullable(),
    nextModel: z.string().max(100),
    design: StageDesignSchema.nullable(),
    pendingDesigns: z
      .array(z.object({ id: z.string().uuid(), brief: z.string().max(2000) }).strict())
      .max(STAGE_MAX_PENDING_DESIGNS)
      .default([]),
  })
  .strict();
export type StageState = z.infer<typeof StageStateSchema>;

export const StageOperationSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("upsert"), widget: StageWidgetSchema }).strict(),
  z
    .object({
      type: z.literal("move"),
      id: z.string().uuid(),
      rect: StageRectSchema,
      view: StagePresentationSchema.shape.view.optional(),
    })
    .strict(),
  z.object({ type: z.literal("remove"), id: z.string().uuid() }).strict(),
]);
export type StageOperation = z.infer<typeof StageOperationSchema>;

export const StageMutationSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    operations: z.array(StageOperationSchema).min(1).max(24),
  })
  .strict();

export const StageTurnSettingsSchema = z
  .object({
    continuity: ContinuitySelectionSchema.optional(),
    model: z.string().max(100).optional(),
    effort: ChatEffortLevelSchema.optional(),
    webSearch: z.boolean().optional(),
    memory: z.boolean().optional(),
    speechFriendly: z.boolean().optional(),
    jevStage: z.literal(true).optional(),
    presentation: StagePresentationSchema.optional(),
  })
  .strict();
export type StageTurnSettings = z.infer<typeof StageTurnSettingsSchema>;

export const StageTurnSchema = z
  .object({
    message: z.string().trim().min(1).max(8000),
    settings: StageTurnSettingsSchema.optional(),
    requestId: z.string().uuid(),
  })
  .strict();

export const StageEventSchema = z
  .object({
    revision: z.number().int().positive(),
    at: z.string().datetime(),
    cause: z.enum([
      "turn",
      "view",
      "layout",
      "design-start",
      "design-complete",
      "design-failed",
      "turn-failed",
      "subagent-start",
      "subagent-complete",
      "subagent-cancel",
      "subagent-failed",
      "reset",
    ]),
    requestId: z.string().uuid().nullable(),
    lastModel: z.string().nullable(),
    nextModel: z.string(),
    usage: z
      .object({ inputTokens: z.number().nonnegative(), outputTokens: z.number().nonnegative() })
      .nullable(),
    call: z
      .object({
        operation: z.enum(["turn", "design", "subagent"]),
        model: z.string(),
        outcome: z.enum(["complete", "failed", "superseded"]),
      })
      .nullable()
      .default(null),
    bundle: StageStateSchema,
  })
  .strict();
export type StageEvent = z.infer<typeof StageEventSchema>;

export function emptyStageState(): StageState {
  return {
    revision: 0,
    updatedAt: new Date().toISOString(),
    widgets: [],
    messages: [],
    summary: "",
    lastModel: null,
    nextModel: "openai/gpt-6-luna",
    design: null,
    pendingDesigns: [],
  };
}
