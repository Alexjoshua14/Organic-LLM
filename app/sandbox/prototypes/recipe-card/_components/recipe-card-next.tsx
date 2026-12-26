"use client";

import type { ReactNode, RefObject } from "react";
import type { RecipeComplexity } from "@/lib/schemas/gen-ui";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import {
  AnimatePresence,
  LayoutGroup,
  motion,
  MotionConfig,
  useReducedMotion,
} from "framer-motion";
import { Check, ChevronDown, ChevronUp, ExternalLink, X } from "lucide-react";

import {
  groupIngredients,
  ingredientMeasure,
  isMeasuredQuantity,
  parseTips,
  splitTimeQualifier,
  stepHeadline,
  tightenRanges,
  type IngredientGroup,
  type RecipeCardNextBlock,
  type RecipeIngredientNext,
} from "./recipe-card-format";
import {
  RECIPE_CARD_BODY_ENTER,
  RECIPE_CARD_BODY_EXIT,
  RECIPE_CARD_GLANCE_INGREDIENTS,
  RECIPE_CARD_GLANCE_STEPS,
  RECIPE_CARD_GROUP_MIN_INGREDIENTS,
  RECIPE_CARD_HEIGHT_SPRING,
  RECIPE_CARD_INSTANT,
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
 * Collapsed, it is a glance card of bounded height: title, times, grouped one-line ingredients
 * and the first step headlines. Opening it grows the same card in place into the full recipe.
 * The details (protein, base, tools) show on open and fold into the summary line once you start
 * cooking. Narrow cards tab between ingredients and steps; wide cards pin ingredients beside the
 * steps. Layout follows the card's own width (container queries), and the content width is
 * capped so a wide screen adds margin, not gaps.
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
      <div className="@container w-full max-w-4xl">
        <LayoutGroup id={bodyId}>
          {/* overflow-clip, not hidden: keeps the radius without breaking sticky ingredients. */}
          <article
            aria-label={`Recipe: ${block.title}`}
            className="relative overflow-clip rounded-xl border border-border bg-card text-card-foreground"
          >
            <AutoHeight>
              <AnimatePresence initial={false} mode="popLayout">
                {expanded ? (
                  <motion.div
                    key="expanded"
                    animate={{ opacity: 1, transition: RECIPE_CARD_BODY_ENTER }}
                    exit={{ opacity: 0, transition: RECIPE_CARD_BODY_EXIT }}
                    initial={{ opacity: 0 }}
                  >
                    <RecipeExpanded
                      block={block}
                      bodyId={bodyId}
                      closeRef={closeRef}
                      partial={partial}
                      onClose={() => toggle(false)}
                    />
                  </motion.div>
                ) : (
                  <motion.div
                    key="glance"
                    animate={{ opacity: 1, transition: RECIPE_CARD_BODY_ENTER }}
                    exit={{ opacity: 0, transition: RECIPE_CARD_BODY_EXIT }}
                    initial={{ opacity: 0 }}
                  >
                    <RecipeGlance
                      block={block}
                      bodyId={bodyId}
                      openRef={openRef}
                      partial={partial}
                      onOpen={() => toggle(true)}
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </AutoHeight>
          </article>
        </LayoutGroup>
      </div>
    </MotionConfig>
  );
}

/** Animates its height to fit its content. Width never changes, so nothing is scaled. */
function AutoHeight({ id, children }: { id?: string; children: ReactNode }) {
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
      className="relative overflow-clip"
      id={id}
      initial={false}
      transition={reduceMotion ? RECIPE_CARD_INSTANT : RECIPE_CARD_HEIGHT_SPRING}
    >
      <div ref={innerRef}>{children}</div>
    </motion.div>
  );
}

/* ──────────────────────────────────────────────────────────────────────────── Header ── */

/** Cuisine · difficulty · servings. In the open card it doubles as the details toggle. */
function SummaryLine({ block }: { block: RecipeCardNextBlock }) {
  const parts: ReactNode[] = [];

  if (block.cuisine) parts.push(block.cuisine);
  if (block.complexity) parts.push(<Difficulty key="difficulty" level={block.complexity} />);
  if (block.servings) parts.push(`Serves ${tightenRanges(block.servings)}`);

  return (
    <span className="inline-flex flex-wrap items-center gap-x-inline-sm gap-y-stack-xs">
      {parts.map((part, i) => (
        <span key={i} className="inline-flex items-center gap-x-inline-sm">
          {i > 0 ? <span aria-hidden>·</span> : null}
          {part}
        </span>
      ))}
    </span>
  );
}

function RecipeTitleBlock({
  block,
  summary,
  trailing,
}: {
  block: RecipeCardNextBlock;
  /** Replaces the plain summary line (the open card makes it a toggle). */
  summary?: ReactNode;
  /** Top-right control (the open card's close button). */
  trailing?: ReactNode;
}) {
  return (
    <header className="flex items-start gap-inline-md p-inset-lg @xl:p-inset-xl">
      <div className="flex min-w-0 flex-1 flex-col gap-stack-lg @3xl:flex-row @3xl:items-end @3xl:justify-between">
        <div className="min-w-0 space-y-stack-xs">
          <div className="text-2xs font-medium uppercase tracking-widest text-muted-foreground">
            {summary ?? <SummaryLine block={block} />}
          </div>
          <h3 className="text-balance text-xl font-light leading-tight tracking-tight @xl:text-2xl @3xl:text-3xl">
            {block.title}
          </h3>
        </div>
        <RecipeTimes block={block} />
      </div>
      {trailing}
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
            <dd className="text-sm text-foreground @xl:text-base">{tightenRanges(value)}</dd>
            {qualifier ? <dd className="text-2xs text-muted-foreground">{qualifier}</dd> : null}
          </div>
        );
      })}
    </dl>
  );
}

/* ───────────────────────────────────────────────────────────────────────────── Glance ── */

function RecipeGlance({
  block,
  partial,
  bodyId,
  openRef,
  onOpen,
}: {
  block: RecipeCardNextBlock;
  partial?: boolean;
  bodyId: string;
  openRef: RefObject<HTMLButtonElement | null>;
  onOpen: () => void;
}) {
  const groups = groupIngredients(block.ingredients, RECIPE_CARD_GROUP_MIN_INGREDIENTS);
  const shownGroups = takeRows(groups, RECIPE_CARD_GLANCE_INGREDIENTS);
  const hiddenIngredients = block.ingredients.length - RECIPE_CARD_GLANCE_INGREDIENTS;
  const hiddenSteps = block.steps.length - RECIPE_CARD_GLANCE_STEPS;

  return (
    <>
      <RecipeTitleBlock block={block} />

      <div
        className="grid gap-stack-2xl px-inset-lg pb-inset-lg @xl:px-inset-xl @xl:pb-inset-xl @3xl:grid-cols-2 @3xl:gap-inline-lg"
        id={bodyId}
      >
        <section aria-label="Ingredients" className="min-w-0">
          <SectionLabel>Ingredients</SectionLabel>
          <IngredientGroups groups={shownGroups} partial={partial} />
          {hiddenIngredients > 0 ? (
            <p className="pt-stack-sm text-xs text-muted-foreground">
              All {block.ingredients.length} ingredients →
            </p>
          ) : null}
        </section>

        <section
          aria-label="Method at a glance"
          className="min-w-0 @3xl:border-l @3xl:border-border @3xl:pl-inset-xl"
        >
          <SectionLabel>Method</SectionLabel>
          <ol className="pt-stack-sm">
            {block.steps.slice(0, RECIPE_CARD_GLANCE_STEPS).map((_, i) => (
              <li key={i} className="flex items-baseline gap-inline-sm py-stack-xs">
                <span className="w-5 shrink-0 text-xs text-muted-foreground">{i + 1}</span>
                <span className="line-clamp-1 text-sm text-foreground">
                  {tightenRanges(stepHeadline(block, i))}
                </span>
              </li>
            ))}
            {partial ? <SkeletonRow /> : null}
          </ol>
          {hiddenSteps > 0 ? (
            <p className="pt-stack-sm text-xs text-muted-foreground">+{hiddenSteps} more steps</p>
          ) : null}
        </section>
      </div>

      <footer className="flex min-h-11 items-center justify-between gap-inline-md border-t border-border px-inset-lg @xl:px-inset-xl">
        <p className="text-xs text-muted-foreground">
          {block.ingredients.length} ingredients · {block.steps.length} steps
          {partial ? " · writing…" : null}
        </p>
        {/* Stretched over the whole card: the glance card is one large target. */}
        <button
          ref={openRef}
          aria-controls={bodyId}
          aria-expanded={false}
          className="organic-focus group inline-flex min-h-11 items-center gap-inline-xs rounded-md px-inset-sm text-xs font-medium text-foreground after:absolute after:inset-0"
          type="button"
          onClick={onOpen}
        >
          Open recipe
          <ChevronDown
            aria-hidden
            className="size-3.5 text-muted-foreground transition-transform group-hover:translate-y-0.5"
          />
        </button>
      </footer>
    </>
  );
}

/** Keeps whole groups in order until `limit` ingredient rows are shown. */
function takeRows(groups: IngredientGroup[], limit: number): IngredientGroup[] {
  const out: IngredientGroup[] = [];
  let left = limit;

  for (const group of groups) {
    if (left <= 0) break;
    out.push({ ...group, items: group.items.slice(0, left) });
    left -= group.items.length;
  }

  return out;
}

function IngredientGroups({
  groups,
  partial,
  checked,
  onToggle,
  className,
}: {
  groups: IngredientGroup[];
  partial?: boolean;
  /** Present in the open card: rows become check-off buttons. */
  checked?: ReadonlySet<number>;
  onToggle?: (index: number) => void;
  className?: string;
}) {
  return (
    <div className={cn("space-y-stack-md pt-stack-sm", className)}>
      {groups.map((group, g) => (
        <div key={group.label ?? g} className="break-inside-avoid">
          {group.label ? (
            <p className="pb-stack-xs text-2xs font-medium text-muted-foreground">{group.label}</p>
          ) : null}
          <ul>
            {group.items.map(({ ing, index }) => (
              <li key={index}>
                {onToggle ? (
                  <button
                    aria-pressed={checked?.has(index) ?? false}
                    className="organic-focus flex min-h-11 w-full items-baseline gap-inline-sm rounded-md text-left"
                    type="button"
                    onClick={() => onToggle(index)}
                  >
                    <CheckMark checked={checked?.has(index) ?? false} />
                    <IngredientLine checked={checked?.has(index)} ing={ing} />
                  </button>
                ) : (
                  <div className="py-stack-xs">
                    <IngredientLine compact ing={ing} />
                  </div>
                )}
              </li>
            ))}
            {partial && g === groups.length - 1 ? <SkeletonRow /> : null}
          </ul>
        </div>
      ))}
    </div>
  );
}

/**
 * One line per ingredient. The amount is right-aligned in a narrow column so it always ends
 * against the name ("30-40 g Parmesan", "1 Egg") and the names share one left edge. Unmeasured
 * amounts ("to taste", "a pinch") sit in the same column, muted, so no row has a hole. The prep
 * note follows the name at the same size, muted, like a cookbook line. In the glance card the
 * line never wraps; the open card shows it in full.
 */
function IngredientLine({
  ing,
  checked,
  compact,
}: {
  ing: RecipeIngredientNext;
  checked?: boolean;
  compact?: boolean;
}) {
  const measure = ingredientMeasure(ing);
  const measured = isMeasuredQuantity(ing);

  return (
    <span
      className={cn(
        "flex min-w-0 flex-1 items-baseline gap-inline-sm text-sm",
        checked && "opacity-50"
      )}
    >
      <span
        className={cn(
          "w-16 shrink-0 whitespace-nowrap text-right",
          measured ? "text-foreground" : "text-xs text-muted-foreground"
        )}
      >
        {measure ? (measured ? tightenRanges(measure) : measure) : null}
      </span>
      <span className={cn("min-w-0", compact && "truncate")}>
        <span className={cn("font-medium text-foreground", checked && "line-through")}>
          {ing.name}
        </span>
        {ing.note ? (
          <span className="text-muted-foreground">, {tightenRanges(ing.note)}</span>
        ) : null}
      </span>
    </span>
  );
}

/* ─────────────────────────────────────────────────────────────────────────── Expanded ── */

function RecipeExpanded({
  block,
  partial,
  bodyId,
  closeRef,
  onClose,
}: {
  block: RecipeCardNextBlock;
  partial?: boolean;
  bodyId: string;
  closeRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"ingredients" | "steps">("ingredients");
  const [checkedIngredients, setCheckedIngredients] = useState<ReadonlySet<number>>(new Set());
  const [doneSteps, setDoneSteps] = useState<ReadonlySet<number>>(new Set());
  const [detailsOpen, setDetailsOpen] = useState(true);
  const autoFoldedRef = useRef(false);
  const detailsId = useId();
  const groups = groupIngredients(block.ingredients, RECIPE_CARD_GROUP_MIN_INGREDIENTS);
  const tips = parseTips(block.notes);
  const hasDetails = Boolean(block.mainProtein || block.mainCarbs || block.equipment?.length);

  // Once you start cooking, the details fold away into the summary line, once. Opening them
  // again by hand keeps them open.
  const startedCooking = () => {
    if (autoFoldedRef.current) return;
    autoFoldedRef.current = true;
    setDetailsOpen(false);
  };

  const summary = hasDetails ? (
    <button
      aria-controls={detailsId}
      aria-expanded={detailsOpen}
      className="organic-focus group -mx-inset-sm inline-flex min-h-11 items-center gap-inline-sm rounded-md px-inset-sm uppercase transition-colors hover:text-foreground"
      type="button"
      onClick={() => {
        autoFoldedRef.current = true;
        setDetailsOpen((o) => !o);
      }}
    >
      <SummaryLine block={block} />
      <span aria-hidden>·</span>
      <span className="inline-flex items-center gap-inline-xs normal-case tracking-normal">
        {detailsOpen ? "Hide details" : detailsLabel(block)}
        <ChevronDown
          aria-hidden
          className={cn("size-3 transition-transform", detailsOpen && "rotate-180")}
        />
      </span>
    </button>
  ) : undefined;

  return (
    <div id={bodyId}>
      <RecipeTitleBlock
        block={block}
        summary={summary}
        trailing={
          <button
            ref={closeRef}
            aria-controls={bodyId}
            aria-expanded
            aria-label="Close recipe"
            className="organic-focus -m-inset-sm inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground"
            type="button"
            onClick={onClose}
          >
            <X aria-hidden className="size-4" />
          </button>
        }
      />

      <div className="space-y-stack-2xl px-inset-lg pb-inset-lg @xl:px-inset-xl @xl:pb-inset-xl">
        {hasDetails ? (
          <AutoHeight id={detailsId}>
            <AnimatePresence initial={false}>
              {detailsOpen ? (
                <motion.div
                  key="details"
                  animate={{ opacity: 1, transition: RECIPE_CARD_BODY_ENTER }}
                  exit={{ opacity: 0, transition: RECIPE_CARD_BODY_EXIT }}
                  initial={{ opacity: 0 }}
                >
                  <RecipeDetails block={block} />
                </motion.div>
              ) : null}
            </AnimatePresence>
          </AutoHeight>
        ) : null}

        {/* Narrow: tabs. Wide (@3xl): ingredients pinned beside the steps, no switching. */}
        <TabsPrimitive.Root
          className="@3xl:grid @3xl:grid-cols-5 @3xl:gap-inline-lg"
          value={tab}
          onValueChange={(v) => {
            setTab(v as typeof tab);
            startedCooking();
          }}
        >
          <TabsPrimitive.List
            aria-label="Recipe sections"
            className="flex gap-inline-lg border-b border-border @3xl:hidden"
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

          <TabsPrimitive.Content
            forceMount
            className={cn(
              "organic-focus rounded-md @3xl:col-span-2 @3xl:block @3xl:self-start @3xl:sticky @3xl:top-0 @3xl:pt-stack-sm",
              tab !== "ingredients" && "hidden"
            )}
            value="ingredients"
          >
            <WideLabel>Ingredients</WideLabel>
            <IngredientGroups
              checked={checkedIngredients}
              className="@xl:columns-2 @xl:gap-inline-lg @3xl:columns-1"
              groups={groups}
              partial={partial}
              onToggle={(i) => {
                setCheckedIngredients((s) => toggleIn(s, i));
                startedCooking();
              }}
            />
          </TabsPrimitive.Content>

          <TabsPrimitive.Content
            forceMount
            className={cn(
              "organic-focus rounded-md @3xl:col-span-3 @3xl:block @3xl:border-l @3xl:border-border @3xl:pl-inset-xl @3xl:pt-stack-sm",
              tab !== "steps" && "hidden"
            )}
            value="steps"
          >
            <WideLabel>Steps</WideLabel>
            <ol className="pt-stack-sm">
              {block.steps.map((step, i) => (
                <li key={i}>
                  <StepItem
                    done={doneSteps.has(i)}
                    headline={block.stepSummaries?.[i]}
                    index={i}
                    step={step}
                    onToggle={() => {
                      setDoneSteps((s) => toggleIn(s, i));
                      startedCooking();
                    }}
                  />
                </li>
              ))}
              {partial ? <SkeletonRow /> : null}
            </ol>
          </TabsPrimitive.Content>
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
                    <GenUIMarkdown inline>{tightenRanges(tip.text)}</GenUIMarkdown>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}

        {block.sourceUrl ? (
          <a
            className="organic-focus inline-flex min-h-11 items-center gap-inline-xs text-xs text-muted-foreground transition-colors hover:text-foreground"
            href={block.sourceUrl}
            rel="noopener noreferrer nofollow"
            target="_blank"
          >
            <ExternalLink aria-hidden className="size-3" />
            Source
          </a>
        ) : null}
      </div>

      <footer className="flex min-h-11 items-center justify-between gap-inline-md border-t border-border px-inset-lg @xl:px-inset-xl">
        <p className="text-xs text-muted-foreground">
          {block.ingredients.length} ingredients · {block.steps.length} steps
          {partial ? " · writing…" : null}
        </p>
        <button
          aria-controls={bodyId}
          aria-expanded
          className="organic-focus inline-flex min-h-11 items-center gap-inline-xs rounded-md px-inset-sm text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          type="button"
          onClick={onClose}
        >
          Close recipe
          <ChevronUp aria-hidden className="size-3.5" />
        </button>
      </footer>
    </div>
  );
}

/** Toggle label while the details are folded: "8 tools", or "Details" when there are none. */
function detailsLabel(block: RecipeCardNextBlock): string {
  const tools = block.equipment?.length;

  return tools ? `${tools} tools` : "Details";
}

/** Protein, base and tools. Serves, cuisine and difficulty live in the summary line. */
function RecipeDetails({ block }: { block: RecipeCardNextBlock }) {
  const facts = [
    block.mainProtein ? { label: "Protein", value: block.mainProtein } : null,
    block.mainCarbs ? { label: "Base", value: block.mainCarbs } : null,
  ].filter((d): d is { label: string; value: string } => d !== null);

  return (
    <div className="space-y-stack-lg">
      {facts.length > 0 ? (
        <dl className="flex flex-wrap divide-x divide-border">
          {facts.map(({ label, value }) => (
            <div key={label} className="min-w-0 space-y-stack-xs px-inset-md first:pl-0 last:pr-0">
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
    <span className="inline-flex items-center gap-inline-xs">
      <span aria-hidden className="inline-flex gap-px">
        {RECIPE_COMPLEXITIES.map((c, i) => (
          <span
            key={c}
            className={cn("h-1.5 w-2 rounded-full", i <= rank ? "bg-foreground" : "bg-border")}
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
      <span className="text-2xs text-muted-foreground">{count}</span>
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
      className="organic-focus flex w-full gap-inline-md rounded-md py-stack-sm text-left"
      type="button"
      onClick={onToggle}
    >
      <span
        aria-hidden
        className={cn(
          "w-8 shrink-0 text-2xl font-light leading-none transition-colors",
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
          <GenUIMarkdown inline>{tightenRanges(step)}</GenUIMarkdown>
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

/** Column heading shown only in the wide cook view, where the tabs are hidden. */
function WideLabel({ children }: { children: ReactNode }) {
  return (
    <h4 className="hidden text-2xs font-medium uppercase tracking-widest text-muted-foreground @3xl:block">
      {children}
    </h4>
  );
}

function CheckMark({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-4 shrink-0 translate-y-0.5 items-center justify-center self-center rounded-full border transition-colors",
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
