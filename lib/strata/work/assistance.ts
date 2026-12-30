import { z } from "zod";

import { ArtifactSchema, StudySchema, type Artifact, type Draft } from "./document";

import { ChatEffortLevelSchema } from "@/lib/schemas/chat-effort";
import { AUTO_CHAT_MODEL_ID } from "@/lib/schemas/chat-model-ids";
import {
  AUTO_RESOLVED_SONNET_MODEL_ID,
  getSelectableChatModels,
  models,
} from "@/lib/schemas/chat-models";

export const SCOUT_MODEL = models.google.flashLite;
export const MAX_PASSAGES = 4;
export const PASSAGE_LIMIT = 6000;
export const MAX_SHARED_ARTIFACT = 16000;

export const WorkRequestSchema = z
  .strictObject({
    pageId: z.uuid(),
    prompt: z.string().trim().min(1).max(7800),
    modelId: z.string().max(128),
    effort: ChatEffortLevelSchema,
    route: z.enum(["single", "extract", "parallel"]),
    freshReader: z.boolean(),
    scoutFocus: z.string().trim().min(1).max(400).optional(),
    // Only explicitly selected content. No conversation IDs, URLs, page history
    // or stored memory fields are needed by any model.
    passages: z
      .array(
        z.strictObject({
          kind: z.enum(["note", "excerpt", "web", "conversation", "draft"]),
          text: z.string().trim().min(1).max(PASSAGE_LIMIT),
        })
      )
      .max(MAX_PASSAGES),
    artifact: ArtifactSchema.optional(),
    direction: z.string().trim().max(2000).optional(),
    observation: z.string().trim().max(2000).optional(),
  })
  .refine(
    (data) =>
      (!data.artifact || JSON.stringify(data.artifact).length <= MAX_SHARED_ARTIFACT) &&
      (!data.freshReader || !!data.artifact) &&
      (data.route === "single" ? !data.scoutFocus : data.passages.length >= 2) &&
      new Set(data.passages.map((p) => p.text)).size === data.passages.length
  );
export type WorkRequest = z.infer<typeof WorkRequestSchema>;

export function workModel(id: string) {
  const resolved = id === AUTO_CHAT_MODEL_ID ? AUTO_RESOLVED_SONNET_MODEL_ID : id;

  return getSelectableChatModels(false).find(
    (m) => m.id === resolved && m.supportsZeroDataRetention
  );
}

/** Reading more text is not in itself a reason to spend more. */
export function shouldSplitReadings(
  route: WorkRequest["route"],
  passages: WorkRequest["passages"]
) {
  return passages.length >= 2 && route !== "single";
}

export const ScoutSchema = z.object({
  quotes: z
    .array(
      z.object({
        quote: z.string().min(1).max(500),
        note: z.string().min(1).max(400),
      })
    )
    .max(3),
  limitation: z.string().max(400),
});
export type Scout = z.infer<typeof ScoutSchema>;

export const ReaderSchema = z.object({
  reaction: z.string().min(1).max(600),
  question: z.string().max(400),
});

const GeneratedRecipeSchema = z.object({
  title: z.string().min(1).max(200),
  servings: z.string().max(120),
  duration: z.string().max(180),
  ingredients: z
    .array(
      z.object({
        name: z.string().min(1).max(300),
        quantity: z.string().max(120),
        unit: z.string().max(120),
        note: z.string().max(400),
      })
    )
    .min(1)
    .max(60),
  steps: z.array(z.string().min(1).max(1600)).min(1).max(40),
  notes: z.string().max(2000),
});

export const ProposalSchema = z.object({
  response: z.string().min(1).max(2400),
  unresolved: z.array(z.string().min(1).max(400)).max(5),
  evidence: z
    .array(
      z.object({
        passage: z.number().int().min(1).max(MAX_PASSAGES),
        quote: z.string().min(1).max(500),
        note: z.string().max(700),
      })
    )
    .max(8),
  note: z
    .object({ title: z.string().min(1).max(200), body: z.string().min(1).max(8000) })
    .nullable(),
  recipe: GeneratedRecipeSchema.nullable(),
  study: StudySchema.nullable(),
});
export type Proposal = z.infer<typeof ProposalSchema>;

export const WorkMetricsSchema = z.object({
  role: z.enum(["lead", "scout", "reader"]),
  model: z.string(),
  passage: z.number().int().positive().optional(),
  elapsedMs: z.number().nonnegative(),
  inputTokens: z.number().nonnegative().nullable(),
  cachedInputTokens: z.number().nonnegative().nullable().optional(),
  outputTokens: z.number().nonnegative().nullable(),
  costUsd: z.number().nonnegative().nullable(),
  basis: z.enum(["billed", "estimated", "unavailable"]),
  ok: z.boolean(),
});
export type WorkMetrics = z.infer<typeof WorkMetricsSchema>;

export const WorkResponseSchema = z.object({
  proposal: ProposalSchema,
  calls: z.array(WorkMetricsSchema),
  readings: z.array(ScoutSchema.extend({ passage: z.number().int().positive() })),
  reader: ReaderSchema.nullable(),
  warnings: z.array(z.string()),
  elapsedMs: z.number().nonnegative(),
});
export type WorkResponse = z.infer<typeof WorkResponseSchema>;

// A reader can see the work, not the page notes, personal direction or evidence.
export function readerView(artifact: Artifact) {
  if (artifact.kind === "note") return { body: artifact.note.body };
  if (artifact.kind === "study") {
    const { left, center, right, size } = artifact.study;

    return { left, center, right, size };
  }
  const { ingredients, steps, servings } = artifact.recipe;

  return {
    ingredients: ingredients.map(({ name, quantity, unit }) => ({ name, quantity, unit })),
    steps,
    servings,
  };
}

/** Convert model-local ordinals back to the exact sources selected for that request. */
export function proposalDraft(proposal: Proposal, sourceIds: string[], base?: Draft): Draft | null {
  if ([proposal.recipe, proposal.study, proposal.note].filter(Boolean).length !== 1) return null;
  const original = base?.artifact;
  const artifact: Artifact | null = proposal.recipe
    ? {
        kind: "recipe",
        recipe: {
          ...(original?.kind === "recipe" ? original.recipe : {}),
          ...proposal.recipe,
        },
      }
    : proposal.study
      ? { kind: "study", study: proposal.study }
      : proposal.note
        ? { kind: "note", note: proposal.note }
        : null;

  if (!artifact) return null;
  const evidence = proposal.evidence.flatMap(({ passage, quote, note }) => {
    const sourceId = sourceIds[passage - 1];

    return sourceId ? [{ sourceId, quote, note }] : [];
  });

  return {
    artifact,
    ...(base?.parentId && { parentId: base.parentId }),
    sourceIds: [...new Set([...(base?.sourceIds ?? []), ...sourceIds])],
    // An old linked quote is still a useful way back. It is not new model input.
    evidence: [
      ...(base?.evidence ?? []).filter(
        (old) => !evidence.some((e) => e.sourceId === old.sourceId && e.quote === old.quote)
      ),
      ...evidence,
    ],
    ...(base?.questions && { questions: base.questions }),
    change: base?.change ?? "",
  };
}
