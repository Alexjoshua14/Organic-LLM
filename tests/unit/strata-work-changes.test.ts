import { expect, test } from "bun:test";
import { artifactChanges } from "@/lib/strata/work/changes";
import {
  emptyWork,
  keepDraft,
  makeDraft,
  forkVersion,
  startSession,
  WorkDocumentSchema,
  type Artifact,
} from "@/lib/strata/work/document";
import { proposalDraft, readerView } from "@/lib/strata/work/assistance";
import { blankArtifact } from "@/lib/strata/work/artifacts";

test("line-level correction keeps the desired change without quietly rewriting the rest", () => {
  const old: Artifact = { kind: "note", note: { title: "Trip", body: "One\nTwo\nThree" } };
  const next: Artifact = { kind: "note", note: { title: "Edited", body: "One\nTry this\nThree" } };
  const changes = artifactChanges(old, next);
  expect(changes.map((c) => c.label)).toEqual(["Title", "Line 2"]);
  expect(changes[0]!.restore()).toEqual({
    kind: "note",
    note: { title: "Trip", body: next.note.body },
  });
  expect(changes[1]!.restore()).toEqual({
    kind: "note",
    note: { title: "Edited", body: old.note.body },
  });
  expect(readerView(old)).toEqual({ body: old.note.body });
  const draft = { ...makeDraft(old), questions: ["Check train", " "] };
  const kept = keepDraft({ ...emptyWork(), draft });
  expect(kept.versions[0]?.questions).toEqual(["Check train"]);
  expect(forkVersion(kept.versions[0]!).questions).toEqual(["Check train"]);
  expect(startSession(kept, kept.versions[0]!.id)).toBe(kept);
  expect(WorkDocumentSchema.parse(kept)).toEqual(kept);
});

test("no positional restoration can duplicate moved steps or drop an inserted ingredient", () => {
  const a: Artifact = {
    kind: "recipe",
    recipe: { title: "Soup", steps: ["A", "B"], ingredients: [{ name: "Stock", quantity: "2" }] },
  };
  const b: Artifact = {
    kind: "recipe",
    recipe: {
      ...a.recipe,
      steps: ["B", "A"],
      ingredients: [{ name: "Water" }, ...a.recipe.ingredients],
    },
  };
  const changes = artifactChanges(a, b);
  expect(changes.map((c) => c.label)).toEqual(["Ingredients", "Method"]);
  expect(changes[0]!.restore()).toEqual({
    kind: "recipe",
    recipe: { ...b.recipe, ingredients: a.recipe.ingredients },
  });
  const c: Artifact = {
    ...a,
    recipe: { ...a.recipe, ingredients: [{ name: "Stock", quantity: "1" }] },
  };
  expect(artifactChanges(a, c)[0]!.restore()).toEqual(a);
});

test("an adjustment preserves earlier evidence without sending or adopting new open questions", () => {
  const sample = blankArtifact("study");
  if (sample.kind !== "study") throw Error("Unexpected sample");
  const base = {
    ...makeDraft(sample, ["note-1"]),
    evidence: [{ sourceId: "note-1", quote: "Two grounds.", note: "Source" }],
    questions: ["Look tomorrow"],
  };
  const next = proposalDraft(
    {
      recipe: null,
      study: { ...sample.study, size: 20 },
      note: null,
      response: "A change",
      unresolved: ["A new guess"],
      evidence: [],
    },
    [],
    base
  )!;
  expect(next.questions).toEqual(base.questions);
  expect(next.evidence).toEqual(base.evidence);
  expect(artifactChanges(base.artifact, next.artifact)[0]?.label).toBe("Size");
});
