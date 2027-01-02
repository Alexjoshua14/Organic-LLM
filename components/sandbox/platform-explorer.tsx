"use client";

import type { LucideIcon } from "lucide-react";

import * as Tabs from "@radix-ui/react-tabs";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Brain,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cpu,
  FileSearch,
  List,
  ListChecks,
  PanelTop,
  X,
  FlaskConical,
  GitBranch,
  Globe,
  Layers,
  MessageSquare,
  Mic,
  Network,
  Search,
  Shield,
  Sparkles,
  Wrench,
} from "lucide-react";

import { OrganicAgent } from "@/components/agents/organic-agent";
import { glass } from "@/components/design-system/primitives";
import { SandboxShell } from "@/components/sandbox/SandboxShell";
import { pageTopBarInsets, triggerRowAlignY } from "@/lib/layout/nav-chrome";
import {
  PLATFORM_CONTEXT_SOURCES,
  PLATFORM_SAFETY_FACTS,
  type PlatformModelRow,
  PLATFORM_TASKS,
  PLATFORM_TOOLS,
  PLATFORM_VIEW_META,
  PLATFORM_VIEWS,
  type PlatformOpenAction,
  type PlatformView,
  findPlatformTool,
  groupByCategory,
  listPlatformModels,
  matchesPlatformQuery,
  parsePlatformView,
  resolvePlatformOpenHref,
} from "@/lib/sandbox/platform-catalog";
import { MODEL_PRICING_AS_OF } from "@/lib/rate-limit/llm-cost";
import { SANDBOX_SCENARIO_REGISTRY } from "@/lib/sandbox/scenarios";
import { cn } from "@/lib/utils";

type ExplorerSelection = {
  view: PlatformView;
  focus: string | null;
};

type ListRow = {
  id: string;
  title: string;
  summary: string;
  category: string;
  icon: LucideIcon;
  facts: Fact[];
  action?: PlatformOpenAction;
  identity?: string;
};

const VIEW_ICONS: Record<PlatformView, LucideIcon> = {
  tasks: MessageSquare,
  models: Cpu,
  tools: Wrench,
  context: Layers,
  safety: Shield,
  lab: FlaskConical,
};

const TASK_ICONS: Record<string, LucideIcon> = {
  "chat-memory-web": Brain,
  "arcadia-gen-ui": Sparkles,
  "rabbit-hole-explore": Network,
  "noesis-explore": BookOpen,
  "ergon-todos": GitBranch,
  "speak-brief": Mic,
  "subagent-lab": Sparkles,
  "pipeline-lab": FlaskConical,
};

const TOOL_ICONS: Record<string, LucideIcon> = {
  search_memories: Brain,
  list_recent_memories: Brain,
  web_search: Globe,
  history_tools: BookOpen,
  render_gen_ui: Layers,
  make_mermaid_diagram: Network,
  github_read: GitBranch,
  manage_tasks: GitBranch,
  kanban_board: Layers,
  mise_prep: Sparkles,
  rabbit_hole_toolset: Network,
  research_lyra: Globe,
  delphi_memory: Brain,
};

const CONTEXT_ICONS: Record<string, LucideIcon> = {
  "last-n": MessageSquare,
  "memory-hits": Brain,
  "web-highlights": Globe,
  "deep-history": BookOpen,
  "rabbit-path": Network,
  "tool-results": Wrench,
};

function readSelection(params: URLSearchParams): ExplorerSelection {
  return {
    view: parsePlatformView(params.get("view")),
    focus: params.get("focus"),
  };
}

type Fact = { label: string; icon: LucideIcon; items: readonly string[] };

const control =
  "organic-lumen-interactive organic-lumen-field min-h-11 cursor-pointer rounded-xl focus-visible:outline-hidden focus-visible:font-bold";
const raised = "shadow-(--cl-lumen-shadow-rest) dark:shadow-none";
const eyebrow = "text-xs font-medium uppercase tracking-wider text-muted-foreground";

function OpenActionButton({
  action,
  navigate,
}: {
  action: PlatformOpenAction;
  navigate: (selection: ExplorerSelection) => void;
}) {
  const className = cn(
    control,
    raised,
    "inline-flex items-center justify-center gap-inline-sm bg-primary px-inset-lg py-inset-sm text-sm font-medium text-primary-foreground"
  );

  if (action.kind === "lab") {
    return (
      <button
        className={className}
        type="button"
        onClick={() => navigate({ view: "lab", focus: action.scenarioId ?? null })}
      >
        <FlaskConical aria-hidden className="size-4 shrink-0" />
        {action.label}
      </button>
    );
  }

  const href = resolvePlatformOpenHref(action);

  return href ? (
    <Link className={className} href={href}>
      {action.label}
      <ArrowUpRight aria-hidden className="size-4 shrink-0" />
    </Link>
  ) : null;
}

function FactList({
  fact,
  navigate,
}: {
  fact: Fact;
  navigate: (next: ExplorerSelection) => void;
}) {
  const { label, icon: Icon, items } = fact;
  if (!items.length) return null;
  const surfaces = label === "Applies to" || label === "Surfaces";
  const list = (
    <ul
      className={cn(
        "gap-stack-sm px-inset-lg pb-inset-lg text-sm leading-relaxed text-muted-foreground",
        surfaces || label === "Tools" ? "flex flex-wrap" : "grid"
      )}
    >
      {items.map((item) => {
        const tool = label === "Tools" ? findPlatformTool(item) : undefined;

        return (
          <li
            key={item}
            className={cn(
              "min-w-0 wrap-anywhere",
              surfaces && "rounded-lg bg-card px-inset-md py-inset-sm text-foreground"
            )}
          >
            {tool ? (
              <button
                className={cn(
                  control,
                  "inline-flex items-center gap-inline-sm border border-border px-inset-md text-foreground"
                )}
                type="button"
                onClick={() => navigate({ view: "tools", focus: tool.id })}
              >
                {tool.label}
                <ArrowUpRight aria-hidden className="size-4 shrink-0" />
              </button>
            ) : (
              item
            )}
          </li>
        );
      })}
    </ul>
  );

  return (
    <section className="rounded-2xl bg-muted/50">
      <h3 className="flex items-center gap-inline-md px-inset-lg pt-inset-lg pb-inset-sm text-sm font-medium">
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">{label}</span>
      </h3>
      {list}
    </section>
  );
}

function Identity({ row }: { row: ListRow }) {
  const Icon = row.icon;

  return (
    <div
      aria-hidden
      className="relative col-start-2 row-span-2 row-start-1 grid size-16 place-items-center self-center justify-self-end @lg/detail:shrink-0 @lg/detail:size-36 @2xl/detail:size-52"
    >
      <div className="absolute inset-0 rounded-full border border-accent/25">
        <div className="absolute inset-0 rounded-full bg-radial from-accent/30 to-transparent blur-lg" />
        <div className="absolute inset-4 hidden rounded-full border border-dashed border-accent/40 @lg/detail:block @2xl/detail:inset-6" />
        <div className="absolute left-1/2 top-0 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent" />
        <div className="absolute right-0 top-1/2 size-2 -translate-y-1/2 translate-x-1/2 rounded-full bg-accent/60" />
      </div>
      <div
        className={cn(
          glass(),
          raised,
          "relative grid size-11 rotate-12 place-items-center rounded-xl bg-card/70 @lg/detail:size-20 @lg/detail:rounded-2xl @2xl/detail:size-28 @2xl/detail:rounded-3xl"
        )}
      >
        <OrganicAgent
          material="hero"
          className="absolute inset-0 size-full rounded-xl opacity-30 @lg/detail:rounded-2xl @2xl/detail:rounded-3xl"
          seed={row.id}
          state="idle"
        />
      </div>
      <Icon className="absolute size-5 @lg/detail:size-9 @2xl/detail:size-12" />
    </div>
  );
}

function DetailShell({
  row,
  navigate,
}: {
  row: ListRow;
  navigate: (next: ExplorerSelection) => void;
}) {
  // Every list here is a few short lines, so all of it is shown: nothing to open, nothing to move.
  const columns = row.facts.length <= 3
    ? [row.facts]
    : [row.facts.filter((_, i) => i % 2 === 0), row.facts.filter((_, i) => i % 2 === 1)];

  return (
    <article
      className={cn(
        raised,
        "@container/detail min-w-0 rounded-3xl border border-border/70 bg-card"
      )}
    >
      <header className="grid grid-cols-[1fr_auto] items-center gap-x-inline-lg gap-y-stack-sm rounded-t-3xl @sm/detail:gap-y-stack-md @lg/detail:flex @lg/detail:flex-row-reverse bg-linear-to-bl from-accent/15 via-transparent to-transparent p-inset-lg wrap-anywhere @sm/detail:p-inset-xl @2xl/detail:p-inset-2xl">
        <Identity row={row} />
        <div className="contents min-w-0 flex-1 flex-col gap-stack-md @lg/detail:flex">
          <p className={eyebrow}>{row.category}</p>
          <h2 className="self-start text-balance font-commissioner text-2xl font-medium tracking-tight @md/detail:text-3xl @2xl/detail:text-4xl">
            {row.title}
          </h2>
          <p className="col-span-full max-w-prose text-pretty text-sm leading-relaxed text-muted-foreground @lg/detail:text-base">
            {row.summary}
          </p>
          {row.identity && (
            <code className="col-span-full select-text text-xs text-muted-foreground">
              {row.identity}
            </code>
          )}
          {row.action && (
            <div className="col-span-full @sm/detail:pt-stack-sm">
              <OpenActionButton action={row.action} navigate={navigate} />
            </div>
          )}
        </div>
      </header>
      <div
        className={cn(
          "grid items-start gap-stack-md p-inset-lg pt-0 @2xl/detail:p-inset-xl @2xl/detail:pt-0",
          columns.length > 1 && "@xl/detail:grid-cols-2"
        )}
      >
        {columns.map((facts, index) => (
          <div key={index} className="grid min-w-0 gap-stack-md">
            {facts.map((fact) => (
              <FactList key={fact.label} fact={fact} navigate={navigate} />
            ))}
          </div>
        ))}
      </div>
    </article>
  );
}

const tokenCount = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 2 });
const usd = new Intl.NumberFormat("en", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});

function modelAccess(model: PlatformModelRow) {
  if (model.adminOnly) return "Admin";

  return model.picker ? "Picker" : "Pin";
}

function modelZdr(model: PlatformModelRow) {
  if (model.requiresZeroDataRetention) return "Required";

  return model.supportsZeroDataRetention ? "Yes" : "No";
}

function modelEffort(levels: readonly string[]) {
  if (levels.length === 0) return "—";
  if (levels.length === 1) return levels[0];

  return `${levels[0]}–${levels[levels.length - 1]}`;
}

function modelValues(model: PlatformModelRow) {
  return {
    Context: model.contextTokens ? tokenCount.format(model.contextTokens) : "—",
    "USD / 1M in · out":
      model.inputPerMillion !== undefined && model.outputPerMillion !== undefined
        ? `${usd.format(model.inputPerMillion)} · ${usd.format(model.outputPerMillion)}`
        : "—",
    Effort: modelEffort(model.effortLevels),
    ZDR: modelZdr(model),
    Access: modelAccess(model),
    "Used by": model.routes.join(", ") || "—",
  };
}

function ModelTable({ rows, focus }: { rows: PlatformModelRow[]; focus: string | null }) {
  const tableRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!focus) return;
    const row = Array.from(
      tableRef.current?.querySelectorAll<HTMLElement>("[data-model]") ?? []
    ).find((node) => node.dataset.model === focus && node.getClientRects().length);

    if (!row) return;
    if (row instanceof HTMLDetailsElement) row.open = true;
    row.scrollIntoView({ block: "center" });
    (row.querySelector("summary") ?? row).focus({ preventScroll: true });
  }, [focus]);
  const groups = groupByCategory(rows.map((row) => ({ ...row, category: row.provider })));
  const columns = Object.keys(modelValues(rows[0]));

  return (
    <section
      ref={tableRef}
      className={cn(
        raised,
        "rounded-3xl border border-border/70 bg-card p-inset-lg @lg:p-inset-xl"
      )}
    >
      <details className="group mb-stack-md">
        <summary
          className={cn(
            control,
            "flex w-fit items-center gap-inline-sm px-inset-sm text-sm font-medium [&::-webkit-details-marker]:hidden"
          )}
        >
          Pricing &amp; column guide
          <ChevronDown aria-hidden className="size-4 group-open:rotate-180" />
        </summary>
        <p className="max-w-prose px-inset-sm py-stack-sm text-sm leading-relaxed text-muted-foreground">
          Input and output prices per million tokens come from the rate-limit table (
          {MODEL_PRICING_AS_OF}). Context is measured in tokens. ZDR means zero data retention. Pins
          are internal models. A dash means no value is listed. The catalog doesn’t track tool or
          vision support.
        </p>
      </details>
      <table className="hidden w-full table-fixed text-left text-sm @5xl:table">
        <caption className="sr-only">Models by provider</caption>
        <thead>
          <tr className="text-xs text-muted-foreground">
            <th className="w-1/4 px-inset-sm" scope="col">
              Model
            </th>
            {columns.map((column) => (
              <th
                key={column}
                className={cn(
                  "px-inset-sm",
                  column === "Used by" && "w-1/5",
                  column === "USD / 1M in · out" && "w-1/6"
                )}
                scope="col"
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        {groups.map((group) => (
          <tbody key={group.category}>
            <tr>
              <th
                className={cn(eyebrow, "px-inset-sm pt-stack-2xl pb-stack-sm text-left")}
                colSpan={columns.length + 1}
                scope="rowgroup"
              >
                {group.category}
              </th>
            </tr>
            {group.items.map((model) => (
              <tr
                key={model.id}
                data-model={model.id}
                tabIndex={-1}
                className={cn(
                  "border-t border-border/70 align-top focus-visible:bg-muted focus-visible:outline-hidden",
                  focus === model.id && "bg-muted/60"
                )}
              >
                <th
                  className="px-inset-sm py-inset-md text-left font-medium wrap-anywhere"
                  scope="row"
                >
                  {model.name}
                  <code className="block select-text text-xs font-normal text-muted-foreground">
                    {model.id}
                  </code>
                </th>
                {Object.entries(modelValues(model)).map(([label, value]) => (
                  <td
                    key={label}
                    className={cn(
                      "px-inset-sm py-inset-md tabular-nums wrap-anywhere",
                      label === "Used by" && "text-xs leading-relaxed text-muted-foreground"
                    )}
                  >
                    {value}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <div className="space-y-stack-2xl @5xl:hidden">
        {groups.map((group) => (
          <section key={group.category} className="space-y-stack-sm">
            <h2 className={cn(eyebrow, "px-inset-sm")}>{group.category}</h2>
            {group.items.map((model) => (
              <details key={model.id} data-model={model.id} className="group">
                <summary
                  className={cn(
                    control,
                    "flex items-center gap-inline-sm px-inset-sm text-sm font-medium wrap-anywhere [&::-webkit-details-marker]:hidden"
                  )}
                >
                  <span className="min-w-0 flex-1">{model.name}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {model.contextTokens ? tokenCount.format(model.contextTokens) : "—"}
                  </span>
                  <ChevronDown aria-hidden className="size-4 shrink-0 group-open:rotate-180" />
                </summary>
                <dl className="space-y-stack-sm rounded-xl bg-muted/60 p-inset-md text-sm wrap-anywhere">
                  {Object.entries({ ID: model.id, ...modelValues(model) }).map(([label, value]) => (
                    <div key={label} className="flex flex-wrap justify-between gap-inline-sm">
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="select-text">{value}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            ))}
          </section>
        ))}
      </div>
    </section>
  );
}

const catalog: Record<Exclude<PlatformView, "models">, ListRow[]> = {
  tasks: PLATFORM_TASKS.map((task) => ({
    ...task,
    icon: TASK_ICONS[task.id] ?? MessageSquare,
    action: task.open,
    facts: [
      { label: "Actions", icon: ListChecks, items: task.actions },
      { label: "Evidence", icon: FileSearch, items: task.evidence },
      { label: "Tools", icon: Wrench, items: task.tools },
      { label: "Models", icon: Cpu, items: task.models },
      { label: "Context", icon: Layers, items: task.context },
      { label: "Boundaries", icon: Shield, items: task.safety },
    ],
  })),
  tools: PLATFORM_TOOLS.map((tool) => ({
    ...tool,
    title: tool.label,
    summary: tool.purpose,
    identity: tool.name,
    icon: TOOL_ICONS[tool.id] ?? Wrench,
    facts: [
      { label: "Available when", icon: ListChecks, items: [tool.availableWhen] },
      { label: "Actions", icon: Sparkles, items: tool.actions },
      { label: "Evidence", icon: FileSearch, items: tool.evidence },
      { label: "Surfaces", icon: PanelTop, items: tool.surfaces },
      { label: "Boundaries", icon: Shield, items: tool.safety },
    ],
  })),
  context: PLATFORM_CONTEXT_SOURCES.map((source) => ({
    ...source,
    icon: CONTEXT_ICONS[source.id] ?? Layers,
    facts: [
      { label: "When it’s included", icon: ListChecks, items: [source.howArmed] },
      { label: "What it carries", icon: Layers, items: source.whatItCarries },
      { label: "Boundaries", icon: Shield, items: source.safety },
    ],
  })),
  safety: PLATFORM_SAFETY_FACTS.map((fact) => ({
    ...fact,
    icon: Shield,
    facts: [{ label: "Applies to", icon: PanelTop, items: fact.appliesTo }],
  })),
  lab: SANDBOX_SCENARIO_REGISTRY.map((scenario) => ({
    id: scenario.id,
    title: scenario.label,
    summary: scenario.description,
    category: "Rabbit Holes",
    icon: FlaskConical,
    facts: [],
  })),
};

function filteredCatalog(query: string) {
  function filter(rows: ListRow[]) {
    const matches = rows.filter((row) =>
      matchesPlatformQuery(
        query,
        row.title,
        row.category,
        row.id,
        row.identity,
        row.summary,
        ...row.facts.flatMap((fact) => fact.items)
      )
    );

    return groupByCategory(matches).flatMap((group) => group.items);
  }

  return {
    tasks: filter(catalog.tasks),
    tools: filter(catalog.tools),
    safety: filter(catalog.safety),
    context: filter(catalog.context),
    lab: filter(catalog.lab),
    models: listPlatformModels().filter((model) =>
      matchesPlatformQuery(
        query,
        model.name,
        model.id,
        model.provider,
        modelAccess(model),
        ...model.routes
      )
    ),
  };
}

function CatalogBrowser({
  rows,
  view,
  focus,
  navigate,
}: {
  rows: ListRow[];
  view: Exclude<PlatformView, "models">;
  focus: string | null;
  navigate: (next: ExplorerSelection) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const browseRef = useRef<HTMLButtonElement>(null);
  const id = useId();
  const index = Math.max(
    0,
    rows.findIndex((row) => row.id === focus)
  );
  const active = rows[index];
  const label = PLATFORM_VIEW_META[view].label;

  function closeOnEscape(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (expanded && event.key === "Escape") {
      setExpanded(false);
      browseRef.current?.focus();
    }
  }

  function select(row: ListRow) {
    if (expanded) browseRef.current?.focus();
    setExpanded(false);
    navigate({ view, focus: row.id });
  }

  const navigation = (
    <nav aria-label={view === "lab" ? "Lab scenarios" : label}>
      <div className="flex items-center gap-inline-sm @4xl:hidden">
        <button
          ref={browseRef}
          aria-controls={id}
          aria-expanded={expanded}
          className={cn(
            control,
            "mr-auto flex items-center gap-inline-sm px-inset-sm text-sm font-medium whitespace-nowrap"
          )}
          type="button"
          onClick={() => setExpanded(!expanded)}
          onKeyDown={closeOnEscape}
        >
          {expanded ? (
            <X aria-hidden className="size-4" />
          ) : (
            <List aria-hidden className="size-4" />
          )}
          <span>
            {expanded ? "Close" : "Browse"}{" "}
            <span className="sr-only @sm:not-sr-only">
              {view === "lab" ? "scenarios" : label.toLowerCase()}
            </span>
          </span>
        </button>
        <span className="shrink-0 text-xs tabular-nums whitespace-nowrap text-muted-foreground">
          {index + 1} / {rows.length}
        </span>
        {rows.length > 1 &&
          ([-1, 1] as const).map((step) => {
            const Icon = step === -1 ? ChevronLeft : ChevronRight;

            return (
              <button
                key={step}
                aria-label={step === -1 ? "Previous item" : "Next item"}
                className={cn(
                  control,
                  "grid size-11 shrink-0 place-items-center border border-border/70"
                )}
                type="button"
                onClick={() => select(rows[(index + step + rows.length) % rows.length])}
                onKeyDown={closeOnEscape}
              >
                <Icon aria-hidden className="size-4" />
              </button>
            );
          })}
      </div>
      <ul
        className={cn("space-y-stack-sm @4xl:block", expanded ? "mt-stack-lg @4xl:mt-0" : "hidden")}
        id={id}
      >
        {rows.map((row) => {
          const Icon = row.icon;
          const selected = row.id === active.id;

          return (
            <li key={row.id}>
              <button
                aria-current={selected || undefined}
                className={cn(
                  control,
                  "flex w-full items-center gap-inline-md px-inset-md py-inset-md text-left text-sm @6xl:px-inset-lg @8xl:py-inset-lg @8xl:text-base",
                  selected
                    ? [raised, "bg-card text-foreground dark:bg-muted"]
                    : "text-muted-foreground hover:text-foreground"
                )}
                data-highlighted={selected || undefined}
                type="button"
                onClick={() => select(row)}
                onKeyDown={closeOnEscape}
              >
                {view !== "lab" && view !== "safety" && (
                  <Icon aria-hidden className={cn("size-5 shrink-0", selected && "text-accent")} />
                )}
                <span className="min-w-0 flex-1">
                  {view !== "lab" && (
                    <span className="block text-xs text-muted-foreground">{row.category}</span>
                  )}
                  <span className="block font-medium text-foreground">{row.title}</span>
                </span>
                {selected && <ChevronRight aria-hidden className="size-4 shrink-0" />}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );

  if (view === "lab") {
    return <SandboxShell embedded initialScenarioId={active.id} navigation={navigation} />;
  }

  return (
    <div className="grid items-start gap-stack-sm @4xl:grid-cols-5 @4xl:gap-stack-2xl @6xl:grid-cols-3 @6xl:gap-stack-3xl">
      <aside className="min-w-0 @4xl:col-span-2 @6xl:col-span-1">{navigation}</aside>
      <section className="min-w-0 @4xl:sticky @4xl:top-4 @4xl:col-span-3 @6xl:col-span-2">
        <span aria-live="polite" className="sr-only">
          {active.title}
        </span>
        <DetailShell key={active.id} navigate={navigate} row={active} />
      </section>
    </div>
  );
}

type SearchScope = PlatformView | "all";

function searchHits(results: ReturnType<typeof filteredCatalog>) {
  return PLATFORM_VIEWS.flatMap((view) =>
    results[view].map((row) => ({
      view,
      focus: row.id,
      label: "name" in row ? row.name : row.title,
      category: "provider" in row ? row.provider : row.category,
    }))
  );
}

function SearchResults({
  hits,
  scope,
  navigate,
  clear,
}: {
  hits: ReturnType<typeof searchHits>;
  scope: SearchScope;
  navigate: (selection: ExplorerSelection) => void;
  clear: () => void;
}) {
  return (
    <section className="space-y-stack-md">
      <p className="text-sm text-muted-foreground" role="status">
        {hits.length ? `${hits.length} ${hits.length === 1 ? "result" : "results"}` : "No matches"}
        {scope === "all" ? " across the catalog" : ` in ${PLATFORM_VIEW_META[scope].label}`}
      </p>
      {!hits.length && (
        <button
          className={cn(control, "border border-border px-inset-lg text-sm")}
          type="button"
          onClick={clear}
        >
          Clear search
        </button>
      )}
      <ul className="grid gap-stack-md @2xl:grid-cols-2 @6xl:grid-cols-3">
        {hits.map((hit) => (
          <li key={hit.view + hit.focus} className="min-w-0">
            <button
              type="button"
              className={cn(
                control,
                "flex size-full items-center gap-inline-md rounded-2xl border border-border/70 bg-card p-inset-lg text-left"
              )}
              onClick={() => navigate(hit)}
            >
              <span className="min-w-0 flex-1 wrap-anywhere">
                <span className="block text-xs text-muted-foreground">
                  {PLATFORM_VIEW_META[hit.view].label} · {hit.category}
                </span>
                <span className="block text-sm font-medium">{hit.label}</span>
              </span>
              <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PlatformExplorer() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { view, focus } = readSelection(params);
  const searchRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const returnToTab = useRef(false);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<SearchScope>("all");
  const searching = Boolean(query.trim());
  const results = useMemo(() => filteredCatalog(query), [query]);
  const hits = searching ? searchHits(results) : [];
  const filteredHits = scope === "all" ? hits : hits.filter((hit) => hit.view === scope);
  const selectedView = searching ? scope : view;
  const views: readonly SearchScope[] = searching ? ["all", ...PLATFORM_VIEWS] : PLATFORM_VIEWS;

  function clearSearch() {
    setQuery("");
    setScope("all");
    searchRef.current?.focus();
  }

  function navigate(next: ExplorerSelection, clear = false) {
    const nextParams = new URLSearchParams(params.toString());

    nextParams.set("view", next.view);
    if (next.focus) nextParams.set("focus", next.focus);
    else nextParams.delete("focus");
    if (clear) {
      returnToTab.current = true;
      setQuery("");
      setScope("all");
      scrollRef.current?.scrollTo({ top: 0 });
    }
    router.replace(`${pathname}?${nextParams}`, { scroll: false });
  }

  useEffect(() => {
    if (!returnToTab.current) return;
    returnToTab.current = false;
    scrollRef.current
      ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      ?.focus({ preventScroll: true });
  }, [view, focus, searching]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;

      if (
        event.defaultPrevented ||
        target?.matches?.("input, textarea, select") ||
        target?.isContentEditable ||
        target?.closest?.('[role="dialog"]')
      )
        return;

      const command = event.metaKey || event.ctrlKey;
      const region = scrollRef.current;

      // A direct link starts with focus on the locked document, outside the scrollport.
      if (
        region &&
        target === document.body &&
        !command &&
        !event.altKey &&
        (event.key === "PageDown" || event.key === "PageUp")
      ) {
        event.preventDefault();
        region.scrollBy({ top: region.clientHeight * (event.key === "PageDown" ? 1 : -1) });

        return;
      }

      if (
        !event.altKey &&
        !event.shiftKey &&
        (command ? event.key.toLowerCase() === "k" : event.key === "/")
      ) {
        event.preventDefault();
        // Claim the catalog shortcut before the global launcher handles it.
        event.stopPropagation();
        scrollRef.current?.scrollTo({ top: 0 });
        searchRef.current?.focus({ preventScroll: true });
      }
    };

    window.addEventListener("keydown", onKeyDown, true);

    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  return (
    <div className="@container flex min-h-0 flex-1 flex-col bg-linear-to-br from-muted/60 via-background to-accent/5 text-foreground motion-reduce:[&_.organic-lumen-interactive::before]:transition-none!">
      <div
        className={cn(
          "mx-auto flex w-full max-w-8xl shrink-0 items-center gap-inline-lg @lg:pb-stack-md @lg:pt-stack-md",
          pageTopBarInsets,
          triggerRowAlignY
        )}
      >
        <Link
          aria-label="Back to Sandbox"
          className={cn(
            control,
            "inline-flex min-w-11 items-center justify-center gap-inline-sm px-inset-sm text-sm text-muted-foreground hover:text-foreground"
          )}
          href="/sandbox"
        >
          <ArrowLeft aria-hidden className="size-4" />
          <span className="hidden @2xl:inline">Sandbox</span>
        </Link>
        <h1 className="hidden font-commissioner text-xl font-medium tracking-tight @lg:block @2xl:text-2xl @6xl:text-3xl">
          Platform Explorer
        </h1>
      </div>
      <div
        ref={scrollRef}
        aria-label="Platform catalog"
        role="region"
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Named scroll region needs keyboard focus for native scrolling.
        tabIndex={0}
        className={cn(
          "min-h-0 flex-1 scroll-py-6 overflow-y-auto focus-visible:bg-muted/50 focus-visible:outline-none",
          view === "lab" && "scroll-pb-40"
        )}
      >
        <Tabs.Root
          className="mx-auto flex min-h-full w-full max-w-8xl flex-col gap-stack-md px-inset-lg pt-stack-sm @lg:px-inset-xl @4xl:gap-stack-xl @4xl:px-inset-2xl"
          value={selectedView}
          onValueChange={(value) => {
            if (searching) setScope(value === "all" ? "all" : parsePlatformView(value));
            else navigate({ view: parsePlatformView(value), focus: null });
          }}
        >
          <header className="flex flex-col gap-stack-sm @3xl:flex-row @3xl:items-center @3xl:gap-inline-lg">
            <h1 className="font-commissioner text-2xl font-medium tracking-tight @lg:hidden">
              Platform Explorer
            </h1>
            <Tabs.List
              aria-label="Platform explorer views"
              className={cn(
                "grid min-w-0 flex-1 grid-cols-3 gap-inline-sm rounded-2xl bg-muted/70 p-inset-sm",
                searching ? "@2xl:grid-cols-7" : "@2xl:grid-cols-6"
              )}
            >
              {views.map((key) => {
                const Icon = key === "all" ? Search : VIEW_ICONS[key];
                const selected = selectedView === key;

                return (
                  <Tabs.Trigger
                    key={key}
                    className={cn(
                      control,
                      "inline-flex min-w-0 items-center justify-center gap-inline-sm text-xs @sm:text-sm @8xl:text-base",
                      key === "all" && "col-span-full @2xl:col-span-1",
                      selected
                        ? [raised, "bg-card font-medium dark:bg-background"]
                        : "text-muted-foreground hover:text-foreground"
                    )}
                    data-highlighted={selected || undefined}
                    value={key}
                  >
                    <Icon
                      aria-hidden
                      className="hidden size-4 shrink-0 @md:block @2xl:hidden @6xl:block"
                    />
                    {key === "all" ? "All" : PLATFORM_VIEW_META[key].label}
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {key === "all" ? hits.length : results[key].length}
                    </span>
                  </Tabs.Trigger>
                );
              })}
            </Tabs.List>
            <div className="organic-lumen-field flex min-h-11 w-full items-center gap-inline-sm rounded-2xl border border-input bg-card pl-inset-md @3xl:w-48 @4xl:w-56 @6xl:w-72 @8xl:w-80">
              <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <input
                ref={searchRef}
                aria-label="Search platform catalog"
                aria-keyshortcuts="/ Meta+k Control+k"
                className="organic-lumen-field min-h-11 min-w-0 flex-1 bg-transparent text-base placeholder:text-muted-foreground focus-visible:outline-hidden"
                placeholder="Search catalog"
                type="text"
                role="searchbox"
                value={query}
                onChange={(event) => {
                  if (!searching) setScope("all");
                  setQuery(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape") clearSearch();
                  if (event.key === "Enter" && !event.nativeEvent.isComposing && filteredHits[0])
                    navigate(filteredHits[0], true);
                }}
              />
              {query ? (
                <button
                  aria-label="Clear search"
                  className={cn(control, "grid size-11 place-items-center")}
                  type="button"
                  onClick={clearSearch}
                >
                  <X aria-hidden className="size-4" />
                </button>
              ) : (
                <kbd className="mr-3 hidden rounded-md border border-border px-inset-sm text-xs text-muted-foreground @lg:block">
                  /
                </kbd>
              )}
            </div>
          </header>
          {views.map((key) => (
            <Tabs.Content
              key={key}
              forceMount={key === "lab" && view === "lab" ? true : undefined}
              className={cn(
                "hidden min-w-0 flex-1 flex-col data-[state=active]:flex",
                (searching || key !== "lab") && "scroll-area-safe-bottom"
              )}
              tabIndex={-1}
              value={key}
            >
              {key === "lab" && view === "lab" && (
                <div className={searching ? "hidden" : "flex min-w-0 flex-1 flex-col"}>
                  <CatalogBrowser
                    focus={focus}
                    navigate={navigate}
                    rows={catalog.lab}
                    view="lab"
                  />
                </div>
              )}
              {searching && selectedView === key ? (
                <SearchResults
                  hits={filteredHits}
                  scope={scope}
                  navigate={(hit) => navigate(hit, true)}
                  clear={clearSearch}
                />
              ) : searching || view === "lab" ? null : view === "models" ? (
                <ModelTable rows={results.models} focus={focus} />
              ) : (
                <CatalogBrowser
                  key={view}
                  focus={focus}
                  navigate={(next) => navigate(next, next.view !== view)}
                  rows={results[view]}
                  view={view}
                />
              )}
            </Tabs.Content>
          ))}
        </Tabs.Root>
      </div>
    </div>
  );
}
