import type { StrataSection } from "@/lib/schemas/strata";

import { z } from "zod";

import { RecipeCardBodySchema, RecipeIngredientSchema } from "@/lib/schemas/gen-ui/recipe-card";
import { httpUrl } from "@/lib/schemas/gen-ui/shared";
import { clientRandomUUID } from "@/lib/client-uuid";

// A partially typed card must round-trip (including an empty step or ingredient).
// Keep the gen-UI fields, even ones the cook doesn't have to fill in.
export const RecipeDraftSchema = RecipeCardBodySchema.extend({
  title: z.string(),
  equipment: z.array(z.string()).max(20).optional(),
  ingredients: z
    .array(RecipeIngredientSchema.extend({ name: z.string() }))
    .min(1)
    .max(60),
  steps: z.array(z.string()).min(1).max(40),
});

const color = z.string().regex(/^#[0-9a-f]{6}$/i);

export const StudySchema = z.object({
  title: z.string(),
  left: color,
  center: color,
  right: color,
  size: z.number().int().min(10).max(90),
  notes: z.string(),
});

export const WorkNoteSchema = z.object({ title: z.string(), body: z.string() });

export const ArtifactSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("note"), note: WorkNoteSchema }),
  z.object({ kind: z.literal("recipe"), recipe: RecipeDraftSchema }),
  z.object({ kind: z.literal("study"), study: StudySchema }),
]);
export type Artifact = z.infer<typeof ArtifactSchema>;
export type Study = z.infer<typeof StudySchema>;

const pointer = z.string().min(1).max(160);

export const ClipSchema = z.object({
  id: z.uuid(),
  origin: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("chat"),
      threadId: pointer,
      messageId: pointer,
      memoryCopy: z.literal(true).optional(),
    }),
    z.object({ kind: z.literal("rabbit"), sessionId: pointer, nodeId: pointer }),
  ]),
  title: z.string().trim().min(1).max(300),
  body: z.string().trim().min(1).max(24000),
  links: z.array(z.object({ title: z.string().max(512), url: httpUrl().max(2048) })).max(24),
});
export type Clip = z.infer<typeof ClipSchema>;

export const EvidenceSchema = z.object({
  sourceId: pointer,
  quote: z.string().min(1).max(500),
  note: z.string().max(700),
});
export type Evidence = z.infer<typeof EvidenceSchema>;

const DraftSchema = z.object({
  artifact: ArtifactSchema,
  parentId: z.uuid().optional(),
  sourceIds: z.array(pointer),
  evidence: z.array(EvidenceSchema),
  change: z.string(),
  questions: z.array(z.string()).optional(),
});

export type Draft = z.infer<typeof DraftSchema>;

export function incompleteReason(artifact: Artifact): string | undefined {
  if (artifact.kind === "note") {
    if (!artifact.note.title.trim()) return "Name this note.";

    return artifact.note.body.trim() ? undefined : "Add something to this note.";
  }
  if (artifact.kind === "study")
    return artifact.study.title.trim() ? undefined : "Name this study.";
  const { title, ingredients, steps } = artifact.recipe;

  if (!title.trim()) return "Name this recipe.";
  if (ingredients.some((item) => !item.name.trim())) return "Fill in or remove empty ingredients.";
  if (steps.some((step) => !step.trim())) return "Fill in or remove empty steps.";
  if (artifact.recipe.equipment?.some((item) => !item.trim()))
    return "Remove empty equipment entries.";
}

const time = z.number().int().nonnegative().safe();
const VersionSchema = DraftSchema.extend({ id: z.uuid(), keptAt: time }).refine(
  (version) => !incompleteReason(version.artifact)
);

export type WorkVersion = z.infer<typeof VersionSchema>;

const position = z.number().int().nonnegative();
const TimerSchema = z.object({
  step: position,
  durationMs: time.positive(),
  // Absolute wall time, never a tick counter. A paused timer has no deadline.
  clock: z.union([z.object({ until: time }), z.object({ remaining: time })]),
});

export type WorkTimer = z.infer<typeof TimerSchema>;

const SessionSchema = z.object({
  id: z.uuid(),
  versionId: z.uuid(),
  startedAt: time,
  endedAt: time.optional(),
  notes: z.string(),
  step: position,
  checked: z.array(position),
  timers: z.array(TimerSchema),
});

export type WorkSession = z.infer<typeof SessionSchema>;

export const WorkDocumentSchema = z
  .object({
    format: z.literal(1),
    direction: z.string(),
    clips: z.array(ClipSchema),
    draft: DraftSchema.optional(),
    versions: z.array(VersionSchema),
    sessions: z.array(SessionSchema),
  })
  .refine((doc) => {
    const versions = new Map<string, WorkVersion>();

    for (const version of doc.versions) {
      if (versions.has(version.id) || (version.parentId && !versions.has(version.parentId)))
        return false;
      versions.set(version.id, version);
    }
    if (doc.draft?.parentId && !versions.has(doc.draft.parentId)) return false;
    if (new Set(doc.clips.map((clip) => clip.id)).size !== doc.clips.length) return false;
    if (new Set(doc.sessions.map((session) => session.id)).size !== doc.sessions.length)
      return false;

    return doc.sessions.every((session, index) => {
      const artifact = versions.get(session.versionId)?.artifact;

      if (!artifact || (session.endedAt === undefined && index !== doc.sessions.length - 1))
        return false;
      if (artifact.kind !== "recipe") return false;
      const { ingredients, steps } = artifact.recipe;

      return (
        session.step < steps.length &&
        session.checked.every((item) => item < ingredients.length) &&
        new Set(session.timers.map((timer) => timer.step)).size === session.timers.length &&
        session.timers.every((timer) => timer.step < steps.length)
      );
    });
  });
export type WorkDocument = z.infer<typeof WorkDocumentSchema>;

export function emptyWork(): WorkDocument {
  return { format: 1, direction: "", clips: [], versions: [], sessions: [] };
}

export function workFromSection(section: StrataSection): WorkDocument | undefined {
  return section.contentJson?.work as WorkDocument | undefined;
}

export function withWork(section: StrataSection, work: WorkDocument): StrataSection {
  return { ...section, contentJson: { ...section.contentJson, work } };
}

export function makeDraft(artifact: Artifact, sourceIds: string[] = []): Draft {
  return { artifact, sourceIds, evidence: [], change: "" };
}

export function titleOf(artifact: Artifact) {
  if (artifact.kind === "note") return artifact.note.title;

  return artifact.kind === "recipe" ? artifact.recipe.title : artifact.study.title;
}

/** Forking an old version keeps its lineage. Editing never rewrites a saved version. */
export function forkVersion(version: WorkVersion): Draft {
  const { artifact, sourceIds, evidence, questions } = version;

  return {
    artifact,
    sourceIds,
    evidence,
    ...(questions && { questions }),
    change: "",
    parentId: version.id,
  };
}

export function discardDraft(doc: WorkDocument): WorkDocument {
  const next = { ...doc };

  delete next.draft;

  return next;
}

export function keepDraft(doc: WorkDocument, now = Date.now()): WorkDocument {
  if (!doc.draft || incompleteReason(doc.draft.artifact)) return doc;
  const version = { ...doc.draft, keptAt: now, id: clientRandomUUID() };

  if (version.questions)
    version.questions = version.questions.filter((question) => question.trim());

  return { ...discardDraft(doc), versions: [...doc.versions, version] };
}

export function activeSession(doc: WorkDocument) {
  const last = doc.sessions.at(-1);

  return last?.endedAt === undefined ? last : undefined;
}

export function startSession(doc: WorkDocument, versionId: string, now = Date.now()): WorkDocument {
  if (
    activeSession(doc) ||
    !doc.versions.some((version) => version.id === versionId && version.artifact.kind === "recipe")
  )
    return doc;
  const session: WorkSession = {
    id: clientRandomUUID(),
    versionId,
    startedAt: now,
    notes: "",
    step: 0,
    checked: [],
    timers: [],
  };

  return { ...doc, sessions: [...doc.sessions, session] };
}

export function updateSession(
  doc: WorkDocument,
  id: string,
  patch: Partial<Pick<WorkSession, "step" | "notes" | "checked" | "timers" | "endedAt">>
): WorkDocument {
  const current = activeSession(doc);

  if (!current || current.id !== id) return doc;
  const next = { ...current, ...patch };

  if (next.endedAt !== undefined) next.timers = [];

  return { ...doc, sessions: [...doc.sessions.slice(0, -1), next] };
}

export function remainingMs(timer: WorkTimer, now: number) {
  return "until" in timer.clock ? Math.max(0, timer.clock.until - now) : timer.clock.remaining;
}

export function toggleTimer(timer: WorkTimer, now: number): WorkTimer {
  return {
    ...timer,
    clock:
      "until" in timer.clock
        ? { remaining: remainingMs(timer, now) }
        : { until: now + timer.clock.remaining },
  };
}
