import type { Artifact } from "./document";

import { recipeIngredientToText } from "@/lib/schemas/gen-ui/recipe-card";

export type Change = {
  label: string;
  before: string;
  after: string;
  restore: () => Artifact;
};

/** Compare actual values, independent of what a model says it changed.
 * Restore collections together on insertion/removal/reordering. Positional
 * restores on a moved list could duplicate one item and drop another. */
export function artifactChanges(previous: Artifact, proposed: Artifact): Change[] {
  const changes: Change[] = [];

  function add(
    label: string,
    before: string | number | undefined,
    after: string | number | undefined,
    restore: Change["restore"]
  ) {
    if (String(before ?? "") !== String(after ?? ""))
      changes.push({ label, before: String(before ?? ""), after: String(after ?? ""), restore });
  }
  function rows<T>(
    label: string,
    plural: string,
    before: T[],
    after: T[],
    show: (item: T) => string,
    identity: (item: T) => string,
    restore: (value: T[]) => Artifact
  ) {
    const names = before.map(identity);
    const moved = after.some((v, i) => identity(v) !== names[i] && names.includes(identity(v)));

    if (moved || before.length !== after.length) {
      add(plural, before.map(show).join("\n"), after.map(show).join("\n"), () => restore(before));

      return;
    }
    before.forEach((v, i) =>
      add(`${label} ${i + 1}`, show(v), show(after[i]!), () =>
        restore(after.map((item, index) => (index === i ? v : item)))
      )
    );
  }
  if (previous.kind === "recipe" && proposed.kind === "recipe") {
    const a = previous.recipe,
      b = proposed.recipe;
    const labels = {
      title: "Title",
      servings: "Serves",
      duration: "Total time",
      notes: "Recipe notes",
    };

    for (const key of Object.keys(labels) as (keyof typeof labels)[]) {
      add(labels[key], a[key], b[key], () => ({ kind: "recipe", recipe: { ...b, [key]: a[key] } }));
    }
    rows(
      "Ingredient",
      "Ingredients",
      a.ingredients,
      b.ingredients,
      recipeIngredientToText,
      (i) => i.name,
      (ingredients) => ({ kind: "recipe", recipe: { ...b, ingredients } })
    );
    rows(
      "Step",
      "Method",
      a.steps,
      b.steps,
      (v) => v,
      (v) => v,
      (steps) => ({ kind: "recipe", recipe: { ...b, steps } })
    );
  } else if (previous.kind === "study" && proposed.kind === "study") {
    const a = previous.study,
      b = proposed.study;
    const labels = {
      title: "Title",
      left: "Left ground",
      right: "Right ground",
      center: "Center",
      size: "Size",
      notes: "Studio notes",
    };

    for (const key of Object.keys(labels) as (keyof typeof labels)[]) {
      add(labels[key], a[key], b[key], () => ({ kind: "study", study: { ...b, [key]: a[key] } }));
    }
  } else if (previous.kind === "note" && proposed.kind === "note") {
    const a = previous.note,
      b = proposed.note;

    add("Title", a.title, b.title, () => ({ kind: "note", note: { ...b, title: a.title } }));
    rows(
      "Line",
      "Text",
      a.body.split("\n"),
      b.body.split("\n"),
      (v) => v,
      (v) => v,
      (lines) => ({ kind: "note", note: { ...b, body: lines.join("\n") } })
    );
  }

  return changes;
}
