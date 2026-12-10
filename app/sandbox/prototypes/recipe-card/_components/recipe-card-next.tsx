"use client";

import type { ReactNode, RefObject } from "react";
import type { RecipeComplexity, RecipeIngredient } from "@/lib/schemas/gen-ui";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import {
  AnimatePresence,
  LayoutGroup,
  motion,
  MotionConfig,
  useReducedMotion,
} from "framer-motion";
import { Check, ChevronDown, ChevronUp, ExternalLink } from "lucide-react";

import {
  ingredientMeasure,
  isMeasuredQuantity,
  parseTips,
  splitTimeQualifier,
  stepHeadline,
  type RecipeCardNextBlock,
} from "./recipe-card-format";
import {
  RECIPE_CARD_BODY_ENTER,
  RECIPE_CARD_BODY_EXIT,
  RECIPE_CARD_GLANCE_INGREDIENTS,
  RECIPE_CARD_GLANCE_STEPS,
  RECIPE_CARD_HEIGHT_SPRING,
  RECIPE_CARD_INSTANT,
  RECIPE_CARD_TAB_FADE,
} from "./recipe-card-timing";

import { RECIPE_COMPLEXITIES, RECIPE_COMPLEXITY_LABEL } from "@/lib/schemas/gen-ui";
import { GenUIMarkdown } from "@/components/chat/gen-ui/GenUIMarkdown";
import { cn } from "@/lib/utils";

type RecipeCardNextProps = {
  block: RecipeCardNextBlock;
  partial?: boolean;
  /** Lab only: start expanded. */
  defaultExpanded?: boolean;
};

/**
 * Recipe card (Next) — docs/design/recipe-card-lab.md.
 *
 * Collapsed, it is a glance card: title, the three times, a scannable ingredient list and a
 * one-line route through the steps. Opening it grows the same card in place into the full recipe:
 * details, tools, tabbed ingredients and steps, and muted tips. Layout follows the card's own
 * width (container queries), not the viewport, so it reads the same in a narrow chat column, a
 * phone and a wide canvas.
 */
export function RecipeCardNext({ block, partial, defaultExpanded = false }: RecipeCardNextProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const bodyId = useId();
  const openRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const toggledRef = useRef(false);

  // Move focus with the state change so keyboard users land on the control that undoes it.
  useEffect(() => {
    if (!toggledRef.current) return;
    (expanded ? closeRef : openRef).current?.focus({ preventScroll: true });
  }, [expanded]);

  const toggle = (next: boolean) => {
    toggledRef.current = true;
    setExpanded(next);
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="@container">
        <LayoutGroup id={bodyId}>
          <article
            aria-label={`Recipe: ${block.title}`}
            className="relative overflow-hidden rounded-xl border border-border bg-card text-card-foreground"
          >
            <RecipeHeader
              block={block}
              closeRef={closeRef}
              bodyId={bodyId}
              expanded={expanded}
              onClose={() => toggle(false)}
            />

            <AutoHeight id={bodyId}>
              <AnimatePresence initial={false} mode="popLayout">
                {expanded ? (
                  <motion.div
                    key="expanded"
                    animate={{ opacity: 1, transition: RECIPE_CARD_BODY_ENTER }}
                    exit={{ opacity: 0, transition: RECIPE_CARD_BODY_EXIT }}
                    initial={{ opacity: 0 }}
                  >
                    <RecipeExpanded block={block} partial={partial} />
                  </motion.div>
                ) : (
                  <motion.div
                    key="glance"
                    animate={{ opacity: 1, transition: RECIPE_CARD_BODY_ENTER }}
                    exit={{ opacity: 0, transition: RECIPE_CARD_BODY_EXIT }}
                    initial={{ opacity: 0 }}
                  >
                    <RecipeGlance block={block} partial={partial} />
                  </motion.div>
                )}
              </AnimatePresence>
            </AutoHeight>

            <footer className="flex min-h-11 items-center justify-between gap-inline-md border-t border-border px-inset-lg @xl:px-inset-xl">
              <p className="text-xs tabular-nums text-muted-foreground">
                {block.ingredients.length} ingredients · {block.steps.length} steps
                {partial ? " · writing…" : null}
              </p>
              {expanded ? (
                <button
                  aria-controls={bodyId}
                  aria-expanded
                  className="organic-focus inline-flex min-h-11 items-center gap-inline-xs rounded-md px-inset-sm text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                  type="button"
                  onClick={() => toggle(false)}
                >
                  Close recipe
                  <ChevronUp aria-hidden className="size-3.5" />
                </button>
              ) : (
                // Stretched over the whole card: the glance card is one large target.
                <button
                  ref={openRef}
                  aria-controls={bodyId}
                  aria-expanded={false}
                  className="organic-focus group inline-flex min-h-11 items-center gap-inline-xs rounded-md px-inset-sm text-xs font-medium text-foreground after:absolute after:inset-0"
                  type="button"
                  onClick={() => toggle(true)}
                >
                  Open recipe
                  <ChevronDown
                    aria-hidden
                    className="size-3.5 text-muted-foreground transition-transform group-hover:translate-y-0.5"
                  />
                </button>
              )}
            </footer>
          </article>
        </LayoutGroup>
      </div>
    </MotionConfig>
  );
}

/** Animates its height to fit its content. Width never changes, so nothing is scaled. */
function AutoHeight({ id, children }: { id: string; children: ReactNode }) {
  const innerRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | "auto">("auto");
  const reduceMotion = useReducedMotion();

  useLayoutEffect(() => {
    const el = innerRef.current;

    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setHeight(entry.borderBoxSize[0].blockSize));

    observer.observe(el);

    return () => observer.disconnect();
  }, []);

  return (
    <motion.div
      animate={{ height }}
      className="relative overflow-hidden"
      id={id}
      initial={false}
      transition={reduceMotion ? RECIPE_CARD_INSTANT : RECIPE_CARD_HEIGHT_SPRING}
    >
      <div ref={innerRef}>{children}</div>
    </motion.div>
  );
}

/* ──────────────────────────────────────────────────────────────────────────── Header ── */

function RecipeHeader({
  block,
  expanded,
  bodyId,
  closeRef,
  onClose,
}: {
  block: RecipeCardNextBlock;
  expanded: boolean;
  bodyId: string;
  closeRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  const eyebrow = [
    block.cuisine,
    block.complexity ? RECIPE_COMPLEXITY_LABEL[block.complexity] : null,
    block.servings ? `Serves ${block.servings}` : null,
  ].filter(Boolean);

  return (
    <header className="flex flex-col gap-stack-lg p-inset-lg @xl:p-inset-xl @3xl:flex-row @3xl:items-end @3xl:justify-between">
      <div className="min-w-0 space-y-stack-xs">
        <div className="flex items-start justify-between gap-inline-md">
          {eyebrow.length > 0 ? (
            <p className="text-2xs font-medium uppercase tracking-widest text-muted-foreground">
              {eyebrow.join(" · ")}
            </p>
          ) : (
            <span />
          )}
          {expanded ? (
            <button
              ref={closeRef}
              aria-controls={bodyId}
              aria-expanded
              aria-label="Close recipe"
              className="organic-focus relative z-10 -m-inset-sm inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground"
              type="button"
              onClick={onClose}
            >
              <ChevronUp aria-hidden className="size-4" />
            </button>
          ) : null}
        </div>
        <h3 className="text-balance text-xl font-light leading-tight tracking-tight @xl:text-2xl @3xl:text-3xl">
          {block.title}
        </h3>
      </div>
      <RecipeTimes block={block} />
    </header>
  );
}

function RecipeTimes({ block }: { block: RecipeCardNextBlock }) {
  const times = [
    { key: "total", label: "Total", raw: block.duration },
    { key: "prep", label: "Prep", raw: block.prepTime },
    { key: "cook", label: "Cook", raw: block.cookTime },
  ].filter((t): t is { key: string; label: string; raw: string } => Boolean(t.raw));

  if (times.length === 0) return null;

  return (
    <dl className="flex shrink-0 divide-x divide-border">
      {times.map(({ key, label, raw }) => {
        const { value, qualifier } = splitTimeQualifier(raw);

        return (
          <div key={key} className="min-w-0 space-y-stack-xs px-inset-md first:pl-0 last:pr-0">
            <dt className="text-2xs font-medium uppercase tracking-widest text-muted-foreground">
              {label}
            </dt>
            <dd className="text-sm tabular-nums text-foreground @xl:text-base">{value}</dd>
            {qualifier ? <dd className="text-2xs text-muted-foreground">{qualifier}</dd> : null}
          </div>
        );
      })}
    </dl>
  );
}

/* ───────────────────────────────────────────────────────────────────────────── Glance ── */

function RecipeGlance({ block, partial }: { block: RecipeCardNextBlock; partial?: boolean }) {
  const hiddenIngredients = Math.max(0, block.ingredients.length - RECIPE_CARD_GLANCE_INGREDIENTS);

  return (
    <div className="grid gap-stack-2xl px-inset-lg pb-inset-lg @xl:px-inset-xl @xl:pb-inset-xl @2xl:grid-cols-2 @2xl:gap-inline-lg">
      <section aria-label="Ingredients" className="min-w-0">
        <SectionLabel>Ingredients</SectionLabel>
        <ul className="divide-y divide-border/60">
          {block.ingredients.map((ing, i) => (
            <li
              key={i}
              className={cn(
                // Narrow cards show the first few; two-column cards have room for the full list.
                i >= RECIPE_CARD_GLANCE_INGREDIENTS && "hidden @2xl:block"
              )}
            >
              <IngredientLine ing={ing} />
            </li>
          ))}
          {partial ? <SkeletonRow /> : null}
        </ul>
        {hiddenIngredients > 0 ? (
          <p className="pt-stack-sm text-xs text-muted-foreground @2xl:hidden">
            +{hiddenIngredients} more
          </p>
        ) : null}
      </section>

      <section
        aria-label="Method at a glance"
        className="min-w-0 @2xl:border-l @2xl:border-border @2xl:pl-inset-lg"
      >
        <SectionLabel>Method</SectionLabel>
        {block.stepSummaries?.length ? (
          <StepRoute block={block} partial={partial} />
        ) : (
          <StepHeadlines block={block} partial={partial} />
        )}
      </section>
    </div>
  );
}

/** Steps as a numbered route: short headlines that wrap like a sentence. */
function StepRoute({ block, partial }: { block: RecipeCardNextBlock; partial?: boolean }) {
  return (
    <ol className="flex flex-wrap items-baseline gap-x-inline-md gap-y-stack-sm pt-stack-sm">
      {block.steps.map((_, i) => (
        <li key={i} className="inline-flex items-baseline gap-inline-xs text-sm text-foreground">
          <span className="text-2xs tabular-nums text-muted-foreground">{i + 1}</span>
          <span>{stepHeadline(block, i)}</span>
          {i < block.steps.length - 1 ? (
            <span aria-hidden className="pl-inline-xs text-muted-foreground/50">
              →
            </span>
          ) : null}
        </li>
      ))}
      {partial ? (
        <li aria-hidden className="h-3 w-16 animate-pulse self-center rounded bg-muted/50" />
      ) : null}
    </ol>
  );
}

/** Fallback when the model sent no summaries: first sentence of each step, one line each. */
function StepHeadlines({ block, partial }: { block: RecipeCardNextBlock; partial?: boolean }) {
  const hidden = Math.max(0, block.steps.length - RECIPE_CARD_GLANCE_STEPS);

  return (
    <>
      <ol className="divide-y divide-border/60">
        {block.steps.slice(0, RECIPE_CARD_GLANCE_STEPS).map((_, i) => (
          <li key={i} className="flex items-baseline gap-inline-md py-stack-sm">
            <span className="w-4 shrink-0 text-2xs tabular-nums text-muted-foreground">
              {i + 1}
            </span>
            <span className="line-clamp-1 text-sm text-foreground">{stepHeadline(block, i)}</span>
          </li>
        ))}
        {partial ? <SkeletonRow /> : null}
      </ol>
      {hidden > 0 ? (
        <p className="pt-stack-sm text-xs text-muted-foreground">+{hidden} more</p>
      ) : null}
    </>
  );
}

/**
 * One ingredient: the name is the scan line (left, strongest), the measure sits right in a
 * tabular column, and the prep note is a quiet second line. Unmeasured amounts ("to taste",
 * "a pinch") are set in italic so they never read as numbers.
 */
function IngredientLine({ ing }: { ing: RecipeIngredient }) {
  const measure = ingredientMeasure(ing);
  const measured = isMeasuredQuantity(ing);

  return (
    <div className="flex items-baseline justify-between gap-inline-md py-stack-sm">
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{ing.name}</p>
        {ing.note ? <p className="text-xs text-muted-foreground">{ing.note}</p> : null}
      </div>
      {measure ? (
        <p
          className={cn(
            "shrink-0 text-right text-sm text-muted-foreground",
            measured ? "tabular-nums" : "text-xs italic"
          )}
        >
          {measure}
        </p>
      ) : null}
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────── Expanded ── */

function RecipeExpanded({ block, partial }: { block: RecipeCardNextBlock; partial?: boolean }) {
  const [tab, setTab] = useState<"ingredients" | "steps">("ingredients");
  const [checkedIngredients, setCheckedIngredients] = useState<ReadonlySet<number>>(new Set());
  const [doneSteps, setDoneSteps] = useState<ReadonlySet<number>>(new Set());
  const tips = parseTips(block.notes);

  return (
    <div className="space-y-stack-2xl px-inset-lg pb-inset-lg @xl:px-inset-xl @xl:pb-inset-xl">
      <RecipeDetails block={block} />

      <TabsPrimitive.Root value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
        <TabsPrimitive.List
          aria-label="Recipe sections"
          className="flex gap-inline-lg border-b border-border"
        >
          <RecipeTab
            active={tab === "ingredients"}
            count={block.ingredients.length}
            value="ingredients"
          >
            Ingredients
          </RecipeTab>
          <RecipeTab active={tab === "steps"} count={block.steps.length} value="steps">
            Steps
          </RecipeTab>
        </TabsPrimitive.List>

        <AnimatePresence initial={false} mode="popLayout">
          <motion.div
            key={tab}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            initial={{ opacity: 0 }}
            transition={RECIPE_CARD_TAB_FADE}
          >
            {tab === "ingredients" ? (
              <TabsPrimitive.Content
                forceMount
                className="organic-focus rounded-md"
                value="ingredients"
              >
                <ul className="grid gap-x-inline-lg pt-stack-sm @3xl:grid-cols-2">
                  {block.ingredients.map((ing, i) => (
                    <li key={i} className="border-b border-border/60">
                      <CheckableIngredient
                        checked={checkedIngredients.has(i)}
                        ing={ing}
                        onToggle={() => setCheckedIngredients((s) => toggleIn(s, i))}
                      />
                    </li>
                  ))}
                  {partial ? <SkeletonRow /> : null}
                </ul>
                <p className="pt-stack-sm text-2xs text-muted-foreground">
                  Tap an ingredient to check it off as you gather.
                </p>
              </TabsPrimitive.Content>
            ) : (
              <TabsPrimitive.Content forceMount className="organic-focus rounded-md" value="steps">
                <ol className="space-y-stack-xs pt-stack-sm">
                  {block.steps.map((step, i) => (
                    <li key={i}>
                      <StepItem
                        done={doneSteps.has(i)}
                        headline={block.stepSummaries?.[i]}
                        index={i}
                        step={step}
                        onToggle={() => setDoneSteps((s) => toggleIn(s, i))}
                      />
                    </li>
                  ))}
                  {partial ? <SkeletonRow /> : null}
                </ol>
              </TabsPrimitive.Content>
            )}
          </motion.div>
        </AnimatePresence>
      </TabsPrimitive.Root>

      {tips.length > 0 ? (
        <section aria-label="Tips" className="rounded-lg bg-muted/40 p-inset-lg">
          <SectionLabel>Tips</SectionLabel>
          <dl className="grid gap-stack-md pt-stack-sm @3xl:grid-cols-3 @3xl:gap-inline-lg">
            {tips.map((tip, i) => (
              <div key={i} className="space-y-stack-xs">
                {tip.label ? (
                  <dt className="text-xs font-medium text-muted-foreground">{tip.label}</dt>
                ) : null}
                <dd className="text-xs leading-relaxed text-muted-foreground">
                  <GenUIMarkdown inline>{tip.text}</GenUIMarkdown>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      {block.sourceUrl ? (
        <a
          className="organic-focus relative z-10 inline-flex min-h-11 items-center gap-inline-xs text-xs text-muted-foreground transition-colors hover:text-foreground"
          href={block.sourceUrl}
          rel="noopener noreferrer nofollow"
          target="_blank"
        >
          <ExternalLink aria-hidden className="size-3" />
          Source
        </a>
      ) : null}
    </div>
  );
}

function RecipeDetails({ block }: { block: RecipeCardNextBlock }) {
  type Detail = { label: string; value: ReactNode };
  const candidates: (Detail | null)[] = [
    block.servings ? { label: "Serves", value: block.servings } : null,
    block.complexity
      ? { label: "Difficulty", value: <Difficulty level={block.complexity} /> }
      : null,
    block.cuisine ? { label: "Cuisine", value: block.cuisine } : null,
    block.mainProtein ? { label: "Protein", value: block.mainProtein } : null,
    block.mainCarbs ? { label: "Base", value: block.mainCarbs } : null,
  ];
  const details = candidates.filter((d): d is Detail => d !== null);

  if (details.length === 0 && !block.equipment?.length) return null;

  return (
    <div className="space-y-stack-lg">
      {details.length > 0 ? (
        <dl className="grid grid-cols-2 gap-x-inline-lg gap-y-stack-md @md:grid-cols-3 @3xl:grid-cols-5">
          {details.map(({ label, value }) => (
            <div key={label} className="min-w-0 space-y-stack-xs">
              <dt className="text-2xs font-medium uppercase tracking-widest text-muted-foreground">
                {label}
              </dt>
              <dd className="text-sm text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {block.equipment?.length ? (
        <div className="space-y-stack-sm">
          <SectionLabel>Tools</SectionLabel>
          <ul className="flex flex-wrap gap-inline-sm">
            {block.equipment.map((tool) => (
              <li
                key={tool}
                className="rounded-full border border-border px-inset-md py-stack-xs text-xs text-foreground"
              >
                {tool}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function Difficulty({ level }: { level: RecipeComplexity }) {
  const rank = RECIPE_COMPLEXITIES.indexOf(level);

  return (
    <span className="inline-flex items-center gap-inline-sm">
      <span aria-hidden className="inline-flex gap-inline-xs">
        {RECIPE_COMPLEXITIES.map((c, i) => (
          <span
            key={c}
            className={cn("h-1.5 w-3 rounded-full", i <= rank ? "bg-foreground" : "bg-border")}
          />
        ))}
      </span>
      {RECIPE_COMPLEXITY_LABEL[level]}
    </span>
  );
}

function RecipeTab({
  value,
  active,
  count,
  children,
}: {
  value: string;
  active: boolean;
  count: number;
  children: ReactNode;
}) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        "organic-focus relative inline-flex min-h-11 items-baseline gap-inline-xs self-end pb-stack-sm pt-stack-md text-sm transition-colors",
        active ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground"
      )}
      value={value}
    >
      {children}
      <span className="text-2xs tabular-nums text-muted-foreground">{count}</span>
      {active ? (
        <motion.span
          aria-hidden
          className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-foreground"
          layoutId="recipe-card-tab-underline"
          transition={RECIPE_CARD_HEIGHT_SPRING}
        />
      ) : null}
    </TabsPrimitive.Trigger>
  );
}

function CheckableIngredient({
  ing,
  checked,
  onToggle,
}: {
  ing: RecipeIngredient;
  checked: boolean;
  onToggle: () => void;
}) {
  const measure = ingredientMeasure(ing);
  const measured = isMeasuredQuantity(ing);

  return (
    <button
      aria-pressed={checked}
      className="organic-focus flex min-h-11 w-full items-baseline gap-inline-md py-stack-sm text-left"
      type="button"
      onClick={onToggle}
    >
      <CheckMark checked={checked} />
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block text-sm font-medium transition-colors",
            checked ? "text-muted-foreground line-through" : "text-foreground"
          )}
        >
          {ing.name}
        </span>
        {ing.note ? <span className="block text-xs text-muted-foreground">{ing.note}</span> : null}
      </span>
      {measure ? (
        <span
          className={cn(
            "shrink-0 text-right text-sm text-muted-foreground",
            measured ? "tabular-nums" : "text-xs italic"
          )}
        >
          {measure}
        </span>
      ) : null}
    </button>
  );
}

function StepItem({
  index,
  step,
  headline,
  done,
  onToggle,
}: {
  index: number;
  step: string;
  headline?: string;
  done: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      aria-pressed={done}
      className="organic-focus flex w-full gap-inline-lg rounded-md py-stack-md text-left"
      type="button"
      onClick={onToggle}
    >
      <span
        aria-hidden
        className={cn(
          "w-8 shrink-0 text-2xl font-light leading-none tabular-nums transition-colors",
          done ? "text-muted-foreground/50" : "text-muted-foreground"
        )}
      >
        {done ? <Check className="size-5" /> : index + 1}
      </span>
      <span className={cn("min-w-0 space-y-stack-xs transition-opacity", done && "opacity-50")}>
        <span className="sr-only">Step {index + 1}. </span>
        {headline ? (
          <span className="block text-sm font-medium text-foreground">{headline}</span>
        ) : null}
        <span className="block max-w-prose text-sm leading-relaxed text-foreground">
          <GenUIMarkdown inline>{step}</GenUIMarkdown>
        </span>
      </span>
    </button>
  );
}

/* ─────────────────────────────────────────────────────────────────────────── Shared ── */

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <h4 className="text-2xs font-medium uppercase tracking-widest text-muted-foreground">
      {children}
    </h4>
  );
}

function CheckMark({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-4 shrink-0 translate-y-0.5 items-center justify-center rounded-full border transition-colors",
        checked ? "border-foreground bg-foreground text-background" : "border-border"
      )}
    >
      {checked ? <Check className="size-3" /> : null}
    </span>
  );
}

function SkeletonRow() {
  return (
    <li aria-hidden className="py-stack-sm">
      <div className="h-3 w-1/2 animate-pulse rounded bg-muted/50" />
    </li>
  );
}

function toggleIn(set: ReadonlySet<number>, i: number): ReadonlySet<number> {
  const next = new Set(set);

  if (next.has(i)) next.delete(i);
  else next.add(i);

  return next;
}
