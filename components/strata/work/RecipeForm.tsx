"use client";

import type { RecipeCardBody, RecipeIngredient } from "@/lib/schemas/gen-ui/recipe-card";

import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";

import { Action, actions, Field, Note, disclosure } from "./controls";

import { Input } from "@/components/third-party/ui/input";
import { Textarea } from "@/components/third-party/ui/textarea";

function move<T>(items: T[], i: number, by: 1 | -1) {
  const copy = [...items];

  copy.splice(i + by, 0, ...copy.splice(i, 1));

  return copy;
}

export function RecipeForm({
  recipe,
  onChange,
}: {
  recipe: RecipeCardBody;
  onChange: (recipe: RecipeCardBody) => void;
}) {
  const { ingredients, steps } = recipe;
  const patch = (fields: Partial<RecipeCardBody>) => onChange({ ...recipe, ...fields });
  const changeIngredient = (index: number, fields: Partial<RecipeIngredient>) =>
    patch({
      ingredients: ingredients.map((value, i) => (i === index ? { ...value, ...fields } : value)),
    });

  return (
    <div className="space-y-stack-xl">
      <Field
        label="Recipe name"
        value={recipe.title}
        onChange={(e) => patch({ title: e.target.value })}
      />
      <div className="grid grid-cols-2 gap-inline-md">
        <Field
          label="Serves"
          value={recipe.servings ?? ""}
          onChange={(e) => patch({ servings: e.target.value })}
        />
        <Field
          label="Total time"
          value={recipe.duration ?? ""}
          onChange={(e) => patch({ duration: e.target.value })}
        />
      </div>
      <details>
        <summary className={disclosure}>Preparation and equipment</summary>
        <div className="grid gap-stack-md @xl:grid-cols-2">
          <Field
            label="Prep time"
            value={recipe.prepTime ?? ""}
            onChange={(e) => patch({ prepTime: e.target.value })}
          />
          <Field
            label="Cook time"
            value={recipe.cookTime ?? ""}
            onChange={(e) => patch({ cookTime: e.target.value })}
          />
          <Field
            label="Equipment, separated by commas"
            value={recipe.equipment?.join(",") ?? ""}
            onChange={(e) =>
              patch({ equipment: e.target.value ? e.target.value.split(",").slice(0, 20) : [] })
            }
          />
          <Field
            label="Cuisine"
            value={recipe.cuisine ?? ""}
            onChange={(e) => patch({ cuisine: e.target.value })}
          />
        </div>
      </details>
      <fieldset className="min-w-0 space-y-stack-md">
        <legend className="font-medium">Ingredients</legend>
        {ingredients.map((ingredient, i) => (
          <div key={i} className="space-y-stack-sm">
            <div className="flex min-w-0 items-center gap-inline-sm">
              <Input
                className="min-h-11 w-16 shrink-0 @xl:w-24"
                aria-label={`Quantity ${i + 1}`}
                placeholder="Qty"
                value={ingredient.quantity ?? ""}
                onChange={(e) => changeIngredient(i, { quantity: e.target.value })}
              />
              <Input
                className="min-h-11 w-16 shrink-0 @xl:w-24"
                aria-label={`Unit ${i + 1}`}
                placeholder="Unit"
                value={ingredient.unit ?? ""}
                onChange={(e) => changeIngredient(i, { unit: e.target.value })}
              />
              <Input
                className="min-h-11 flex-1"
                aria-label={`Ingredient ${i + 1}`}
                placeholder="Ingredient"
                value={ingredient.name}
                onChange={(e) => changeIngredient(i, { name: e.target.value })}
              />
              <Action
                variant="ghost"
                className="size-11"
                aria-label={`Remove ingredient ${i + 1}`}
                disabled={ingredients.length === 1}
                onClick={() => patch({ ingredients: ingredients.filter((_, j) => j !== i) })}
              >
                <X aria-hidden />
              </Action>
            </div>
            {ingredient.note !== undefined && (
              <Input
                className="min-h-11"
                aria-label={`Ingredient note ${i + 1}`}
                value={ingredient.note}
                onChange={(e) => changeIngredient(i, { note: e.target.value })}
              />
            )}
          </div>
        ))}
        <Action
          disabled={ingredients.length >= 60}
          onClick={() => patch({ ingredients: [...ingredients, { name: "" }] })}
        >
          <Plus aria-hidden />
          Add ingredient
        </Action>
      </fieldset>
      <fieldset className="min-w-0 space-y-stack-md">
        <legend className="font-medium">Method</legend>
        {steps.map((value, i) => (
          <div className="space-y-stack-xs" key={i}>
            <div className={actions}>
              <span className="mr-auto text-sm text-muted-foreground">Step {i + 1}</span>
              <Action
                variant="ghost"
                className="size-11"
                aria-label={`Move step ${i + 1} up`}
                disabled={!i}
                onClick={() => patch({ steps: move(steps, i, -1) })}
              >
                <ArrowUp aria-hidden />
              </Action>
              <Action
                variant="ghost"
                className="size-11"
                aria-label={`Move step ${i + 1} down`}
                disabled={i === steps.length - 1}
                onClick={() => patch({ steps: move(steps, i, 1) })}
              >
                <ArrowDown aria-hidden />
              </Action>
              <Action
                variant="ghost"
                className="size-11"
                aria-label={`Remove step ${i + 1}`}
                disabled={steps.length === 1}
                onClick={() => patch({ steps: steps.filter((_, j) => j !== i) })}
              >
                <X aria-hidden />
              </Action>
            </div>
            <Textarea
              aria-label={`Step ${i + 1}`}
              value={value}
              rows={2}
              onChange={(e) =>
                patch({ steps: steps.map((s, j) => (i === j ? e.target.value : s)) })
              }
            />
          </div>
        ))}
        <Action disabled={steps.length >= 40} onClick={() => patch({ steps: [...steps, ""] })}>
          <Plus aria-hidden />
          Add step
        </Action>
      </fieldset>
      <Note
        label="Recipe notes"
        value={recipe.notes ?? ""}
        onChange={(e) => patch({ notes: e.target.value })}
      />
    </div>
  );
}
