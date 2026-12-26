"use client";

import type { ReactNode } from "react";

import { useState } from "react";

import { RECIPE_LAB_FIXTURES, type RecipeLabFixtureId } from "../_fixtures/recipes";

import { RecipeCardNext } from "./recipe-card-next";

import { RecipeCard } from "@/components/chat/gen-ui/blocks/RecipeCard";
import { cn } from "@/lib/utils";

/** Frame widths the card is checked at. The card sizes itself by container, not viewport. */
const WIDTHS = [
  { id: "phone", label: "Phone", className: "max-w-sm" },
  { id: "split", label: "Split pane", className: "max-w-2xl" },
  // Matches the chat thread column (components/chat/chat.tsx, max-w-4xl).
  { id: "chat", label: "Chat column", className: "max-w-4xl" },
  { id: "wide", label: "Wide", className: "max-w-6xl" },
] as const;

type WidthId = (typeof WIDTHS)[number]["id"];

export function RecipeCardLab() {
  const [fixtureId, setFixtureId] = useState<RecipeLabFixtureId>("tarte");
  const [widthId, setWidthId] = useState<WidthId>("chat");
  const [showCurrent, setShowCurrent] = useState(true);

  const fixture = RECIPE_LAB_FIXTURES.find((f) => f.id === fixtureId) ?? RECIPE_LAB_FIXTURES[0];
  const width = WIDTHS.find((w) => w.id === widthId) ?? WIDTHS[2];

  return (
    <div className="space-y-stack-2xl">
      <div className="flex flex-wrap items-end gap-x-inline-lg gap-y-stack-md">
        <Segmented
          label="Recipe"
          options={RECIPE_LAB_FIXTURES.map((f) => ({ id: f.id, label: f.label }))}
          value={fixtureId}
          onChange={setFixtureId}
        />
        <Segmented
          label="Width"
          options={WIDTHS.map((w) => ({ id: w.id, label: w.label }))}
          value={widthId}
          onChange={setWidthId}
        />
        <Segmented
          label="Shipped card"
          options={[
            { id: "show", label: "Show" },
            { id: "hide", label: "Hide" },
          ]}
          value={showCurrent ? "show" : "hide"}
          onChange={(v) => setShowCurrent(v === "show")}
        />
      </div>

      <LabStage label="Next" note="Click the card to open it in place.">
        <div className={cn("w-full", width.className)}>
          {/* Remount on fixture change so open/checked state resets. */}
          <RecipeCardNext key={fixture.id} block={fixture.block} partial={fixture.partial} />
        </div>
      </LabStage>

      {showCurrent ? (
        <LabStage label="Current (shipped)" note="components/chat/gen-ui/blocks/RecipeCard.tsx">
          <div className={cn("w-full", width.className)}>
            <RecipeCard block={fixture.block} partial={fixture.partial} />
          </div>
        </LabStage>
      ) : null}
    </div>
  );
}

function LabStage({ label, note, children }: { label: string; note: string; children: ReactNode }) {
  return (
    <section className="space-y-stack-md">
      <div className="flex flex-wrap items-baseline gap-inline-md">
        <h2 className="text-sm font-medium">{label}</h2>
        <p className="text-xs text-muted-foreground">{note}</p>
      </div>
      {children}
    </section>
  );
}

function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <fieldset className="space-y-stack-xs">
      <legend className="text-2xs font-medium uppercase tracking-widest text-muted-foreground">
        {label}
      </legend>
      <div className="flex flex-wrap gap-inline-sm rounded-lg border border-border p-inset-sm">
        {options.map((o) => (
          <button
            key={o.id}
            aria-pressed={o.id === value}
            className={cn(
              "organic-focus min-h-11 rounded-md px-inset-md text-xs transition-colors",
              o.id === value
                ? "bg-foreground text-background"
                : "text-muted-foreground hover:text-foreground"
            )}
            type="button"
            onClick={() => onChange(o.id)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
