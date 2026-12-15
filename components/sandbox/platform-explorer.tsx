"use client";

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Brain,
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

import { OrganicAgentMark } from "@/components/agents/organic-agent-mark";
import { SandboxShell } from "@/components/sandbox/SandboxShell";
import { pageTopBarInsets, triggerRowAlignY } from "@/lib/layout/nav-chrome";
import {
  PLATFORM_CONTEXT_SOURCES,
  PLATFORM_SAFETY_FACTS,
  PLATFORM_TASKS,
  PLATFORM_TOOLS,
  PLATFORM_VIEW_META,
  PLATFORM_VIEWS,
  type PlatformOpenAction,
  type PlatformView,
  findPlatformTask,
  findPlatformTool,
  groupByCategory,
  listPlatformModels,
  matchesPlatformQuery,
  parsePlatformView,
  resolvePlatformOpenHref,
} from "@/lib/sandbox/platform-catalog";
import { SANDBOX_SCENARIO_REGISTRY } from "@/lib/sandbox/scenarios";
import { cn } from "@/lib/utils";

type ExplorerSelection = {
  view: PlatformView;
  focus: string | null;
};

type ListRow = {
  id: string;
  title: string;
  subtitle?: string;
  category: string;
  icon: LucideIcon;
  seed: string;
};

const VIEW_ICONS: Record<PlatformView, LucideIcon> = {
  tasks: MessageSquare,
  models: Sparkles,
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

function FactList({ label, items }: { label: string; items: readonly string[] }) {
  if (items.length === 0) return null;

  return (
    <section className="space-y-stack-sm">
      <h3 className="font-commissioner text-2xs font-medium uppercase tracking-widest text-muted-foreground">
        {label}
      </h3>
      <ul className="space-y-stack-sm text-sm leading-relaxed text-foreground/90">
        {items.map((item) => (
          <li key={item} className="flex gap-inline-sm">
            <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-foreground/35" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function OpenActionButton({
  action,
  onLab,
}: {
  action: PlatformOpenAction;
  onLab: (scenarioId?: string) => void;
}) {
  if (action.kind === "lab") {
    return (
      <button
        className="organic-focus organic-lumen-interactive inline-flex min-h-11 items-center gap-inline-sm rounded-xl border border-border/70 px-inset-lg text-sm text-foreground"
        type="button"
        onClick={() => onLab(action.scenarioId)}
      >
        <FlaskConical aria-hidden className="size-4" />
        {action.label}
      </button>
    );
  }

  const href = resolvePlatformOpenHref(action);

  if (!href) return null;

  return (
    <Link
      className="organic-focus organic-lumen-interactive inline-flex min-h-11 items-center gap-inline-sm rounded-xl border border-border/70 px-inset-lg text-sm text-foreground"
      href={href}
    >
      {action.label}
      <ArrowUpRight aria-hidden className="size-4" />
    </Link>
  );
}

function DetailShell({
  eyebrow,
  title,
  summary,
  markSeed,
  markLabel,
  identity,
  children,
  action,
}: {
  eyebrow: string;
  title: string;
  summary?: string;
  markSeed: string;
  markLabel: string;
  identity?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <article className="organic-lumen-interactive mx-auto w-full max-w-3xl space-y-stack-2xl rounded-2xl border border-border/60 p-inset-lg sm:p-inset-xl">
      <header className="flex gap-inline-lg">
        <OrganicAgentMark
          className="size-14 shrink-0 rounded-2xl sm:size-16"
          label={markLabel}
          seed={markSeed}
          state="idle"
        />
        <div className="min-w-0 space-y-stack-sm">
          <p className="font-commissioner text-2xs font-medium uppercase tracking-widest text-muted-foreground">
            {eyebrow}
          </p>
          <h2 className="font-commissioner text-2xl font-light tracking-tight text-foreground sm:text-3xl">
            {title}
          </h2>
          {identity}
          {summary ? (
            <p className="max-w-prose text-sm leading-relaxed text-muted-foreground sm:text-base">
              {summary}
            </p>
          ) : null}
        </div>
      </header>
      {children}
      {action ? <div className="pt-stack-sm">{action}</div> : null}
    </article>
  );
}

function MasterListButton({
  selected,
  title,
  subtitle,
  icon: Icon,
  onSelect,
}: {
  selected: boolean;
  title: string;
  subtitle?: string;
  icon: LucideIcon;
  onSelect: () => void;
}) {
  return (
    <button
      aria-current={selected ? "true" : undefined}
      className={cn(
        "organic-focus organic-lumen-interactive flex w-full items-start gap-inline-md rounded-xl px-inset-md py-stack-md text-left transition-colors motion-reduce:transition-none",
        selected
          ? "border border-border/80 text-foreground"
          : "border border-transparent text-muted-foreground hover:text-foreground"
      )}
      type="button"
      onClick={onSelect}
    >
      <span
        aria-hidden
        className={cn(
          "mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/50",
          selected ? "text-foreground" : "text-muted-foreground"
        )}
      >
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-foreground">{title}</span>
        {subtitle ? (
          <span className="mt-stack-xs block text-xs leading-relaxed text-muted-foreground line-clamp-2">
            {subtitle}
          </span>
        ) : null}
      </span>
    </button>
  );
}

function CategorizedList({
  rows,
  selectedId,
  onSelect,
  emptyLabel,
}: {
  rows: ListRow[];
  selectedId?: string;
  onSelect: (id: string) => void;
  emptyLabel: string;
}) {
  const groups = useMemo(() => groupByCategory(rows), [rows]);

  if (rows.length === 0) {
    return <p className="px-inset-md py-stack-lg text-sm text-muted-foreground">{emptyLabel}</p>;
  }

  return (
    <div className="space-y-stack-lg px-inset-sm py-stack-sm">
      {groups.map((group) => (
        <section key={group.category} className="space-y-stack-xs">
          <h3 className="px-inset-md font-commissioner text-2xs font-medium uppercase tracking-widest text-muted-foreground">
            {group.category}
          </h3>
          <ul className="space-y-stack-xs">
            {group.items.map((row) => (
              <li key={row.id}>
                <MasterListButton
                  icon={row.icon}
                  selected={selectedId === row.id}
                  subtitle={row.subtitle}
                  title={row.title}
                  onSelect={() => onSelect(row.id)}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function PlatformExplorer() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tablistId = useId();
  const searchId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const models = useMemo(() => listPlatformModels(), []);
  const labScenarios = useMemo(
    () =>
      SANDBOX_SCENARIO_REGISTRY.map((scenario) => ({
        id: scenario.id,
        label: scenario.label,
        description: scenario.description,
        category: "Scenarios",
      })),
    []
  );

  const selection = useMemo(() => readSelection(searchParams), [searchParams]);
  const [labScenarioId, setLabScenarioId] = useState<string | undefined>(undefined);
  const [query, setQuery] = useState("");

  const setSelection = useCallback(
    (next: ExplorerSelection) => {
      const params = new URLSearchParams(searchParams.toString());

      params.set("view", next.view);
      if (next.focus) params.set("focus", next.focus);
      else params.delete("focus");
      const nextQuery = params.toString();

      router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams]
  );

  const openLab = useCallback(
    (scenarioId?: string) => {
      setLabScenarioId(scenarioId);
      setSelection({ view: "lab", focus: scenarioId ?? null });
    },
    [setSelection]
  );

  useEffect(() => {
    if (selection.view === "lab" && selection.focus) {
      setLabScenarioId(selection.focus);
    }
  }, [selection.focus, selection.view]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      const editing =
        tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable;

      if (
        (event.key === "/" ||
          ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k")) &&
        !editing
      ) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const viewCounts = useMemo(
    () => ({
      tasks: PLATFORM_TASKS.length,
      models: models.length,
      tools: PLATFORM_TOOLS.length,
      context: PLATFORM_CONTEXT_SOURCES.length,
      safety: PLATFORM_SAFETY_FACTS.length,
      lab: labScenarios.length,
    }),
    [labScenarios.length, models.length]
  );

  const taskRows = useMemo(
    () =>
      PLATFORM_TASKS.filter((task) =>
        matchesPlatformQuery(query, task.title, task.summary, task.category, task.id)
      ).map(
        (task): ListRow => ({
          id: task.id,
          title: task.title,
          subtitle: task.summary,
          category: task.category,
          icon: TASK_ICONS[task.id] ?? MessageSquare,
          seed: task.id,
        })
      ),
    [query]
  );

  const modelRows = useMemo(
    () =>
      models
        .filter((model) =>
          matchesPlatformQuery(
            query,
            model.name,
            model.id,
            model.provider,
            model.adminOnly ? "admin" : undefined
          )
        )
        .map(
          (model): ListRow => ({
            id: model.id,
            title: model.name,
            subtitle: `${model.provider}${model.adminOnly ? " · admin" : ""}${
              model.picker ? "" : " · catalog pin"
            }`,
            category: model.provider,
            icon: Sparkles,
            seed: model.id,
          })
        ),
    [models, query]
  );

  const toolRows = useMemo(
    () =>
      PLATFORM_TOOLS.filter((tool) =>
        matchesPlatformQuery(query, tool.label, tool.name, tool.purpose, tool.category, tool.id)
      ).map(
        (tool): ListRow => ({
          id: tool.id,
          title: tool.label,
          subtitle: tool.purpose,
          category: tool.category,
          icon: TOOL_ICONS[tool.id] ?? Wrench,
          seed: tool.id,
        })
      ),
    [query]
  );

  const contextRows = useMemo(
    () =>
      PLATFORM_CONTEXT_SOURCES.filter((source) =>
        matchesPlatformQuery(query, source.title, source.summary, source.category, source.id)
      ).map(
        (source): ListRow => ({
          id: source.id,
          title: source.title,
          subtitle: source.summary,
          category: source.category,
          icon: CONTEXT_ICONS[source.id] ?? Layers,
          seed: source.id,
        })
      ),
    [query]
  );

  const safetyRows = useMemo(
    () =>
      PLATFORM_SAFETY_FACTS.filter((fact) =>
        matchesPlatformQuery(query, fact.title, fact.summary, fact.category, fact.id)
      ).map(
        (fact): ListRow => ({
          id: fact.id,
          title: fact.title,
          subtitle: fact.summary,
          category: fact.category,
          icon: Shield,
          seed: fact.id,
        })
      ),
    [query]
  );

  const labRows = useMemo(
    () =>
      labScenarios
        .filter((scenario) =>
          matchesPlatformQuery(query, scenario.label, scenario.description, scenario.id)
        )
        .map(
          (scenario): ListRow => ({
            id: scenario.id,
            title: scenario.label,
            subtitle: scenario.description,
            category: scenario.category,
            icon: FlaskConical,
            seed: scenario.id,
          })
        ),
    [labScenarios, query]
  );

  const activeTask =
    findPlatformTask(selection.focus) ??
    (selection.view === "tasks"
      ? (findPlatformTask(taskRows[0]?.id) ?? PLATFORM_TASKS[0])
      : undefined);
  const activeTool =
    findPlatformTool(selection.focus) ??
    (selection.view === "tools"
      ? (findPlatformTool(toolRows[0]?.id) ?? PLATFORM_TOOLS[0])
      : undefined);
  const activeContext =
    PLATFORM_CONTEXT_SOURCES.find((item) => item.id === selection.focus) ??
    (selection.view === "context"
      ? (PLATFORM_CONTEXT_SOURCES.find((item) => item.id === contextRows[0]?.id) ??
        PLATFORM_CONTEXT_SOURCES[0])
      : undefined);
  const activeSafety =
    PLATFORM_SAFETY_FACTS.find((item) => item.id === selection.focus) ??
    (selection.view === "safety"
      ? (PLATFORM_SAFETY_FACTS.find((item) => item.id === safetyRows[0]?.id) ??
        PLATFORM_SAFETY_FACTS[0])
      : undefined);
  const activeModel =
    models.find((item) => item.id === selection.focus) ??
    (selection.view === "models"
      ? (models.find((item) => item.id === modelRows[0]?.id) ?? models[0])
      : undefined);

  const masterSelectedId =
    selection.view === "tasks"
      ? activeTask?.id
      : selection.view === "models"
        ? activeModel?.id
        : selection.view === "tools"
          ? activeTool?.id
          : selection.view === "context"
            ? activeContext?.id
            : selection.view === "safety"
              ? activeSafety?.id
              : labScenarioId;

  const masterRows =
    selection.view === "tasks"
      ? taskRows
      : selection.view === "models"
        ? modelRows
        : selection.view === "tools"
          ? toolRows
          : selection.view === "context"
            ? contextRows
            : selection.view === "safety"
              ? safetyRows
              : labRows;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className={cn("shrink-0 border-b border-border/60", pageTopBarInsets)}>
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-inline-md",
            triggerRowAlignY
          )}
        >
          <Link
            className="organic-focus organic-lumen-interactive inline-flex min-h-11 items-center gap-inline-sm rounded-lg px-inset-sm text-sm text-muted-foreground hover:text-foreground"
            href="/sandbox"
          >
            <ArrowLeft aria-hidden className="size-4" />
            Sandbox
          </Link>
          <p className="text-2xs font-medium uppercase tracking-widest text-muted-foreground">
            Admin · live catalog
          </p>
        </div>

        <div className="flex flex-col gap-stack-md pb-stack-md pt-stack-sm lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl space-y-stack-xs">
            <h1 className="font-commissioner text-2xl font-light tracking-tight text-foreground sm:text-3xl">
              Platform Explorer
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Tasks, models, tools, context, and safety — as Organic actually arms them. No invented
              metrics.
            </p>
          </div>

          <label
            className="organic-lumen-field flex h-11 w-full max-w-sm items-center gap-inline-sm rounded-xl border border-input px-inset-md"
            htmlFor={searchId}
          >
            <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <input
              ref={searchRef}
              aria-label="Search platform catalog"
              // The field glows on focus. outline-hidden keeps the forced-colors outline.
              className="min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-hidden"
              id={searchId}
              placeholder="Search catalog…"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <kbd className="hidden shrink-0 rounded-md border border-border/60 px-inset-sm py-stack-xs text-2xs text-muted-foreground sm:inline">
              / or ⌘K
            </kbd>
          </label>
        </div>

        <nav aria-label="Platform explorer views" className="pb-stack-md" id={tablistId}>
          <div className="flex gap-inline-xs overflow-x-auto pb-stack-xs" role="tablist">
            {PLATFORM_VIEWS.map((view) => {
              const meta = PLATFORM_VIEW_META[view];
              const Icon = VIEW_ICONS[view];
              const selected = selection.view === view;
              const count = viewCounts[view];

              return (
                <button
                  key={view}
                  aria-controls={`${tablistId}-${view}`}
                  aria-selected={selected}
                  className={cn(
                    "organic-focus organic-lumen-interactive inline-flex min-h-11 shrink-0 items-center gap-inline-sm rounded-xl border px-inset-md text-sm transition-colors motion-reduce:transition-none",
                    selected
                      ? "border-border/80 text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground"
                  )}
                  role="tab"
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setSelection({ view, focus: null });
                  }}
                >
                  <Icon aria-hidden className="size-4" />
                  <span className="font-medium">{meta.label}</span>
                  <span className="font-commissioner text-2xs tabular-nums text-muted-foreground">
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      </header>

      <div
        className="flex min-h-0 flex-1 flex-col lg:flex-row"
        id={`${tablistId}-${selection.view}`}
      >
        {selection.view === "lab" ? (
          <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
            <aside className="max-h-64 w-full shrink-0 overflow-y-auto border-b border-border/50 lg:max-h-none lg:w-96 lg:border-r lg:border-b-0">
              <CategorizedList
                emptyLabel="No lab scenarios match that search."
                rows={labRows}
                selectedId={labScenarioId}
                onSelect={(id) => openLab(id)}
              />
            </aside>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <div className="shrink-0 border-b border-border/50 px-inset-lg py-stack-md">
                <p className="text-sm text-muted-foreground">{PLATFORM_VIEW_META.lab.blurb}</p>
              </div>
              <div className="min-h-0 flex-1 overflow-hidden">
                <SandboxShell initialScenarioId={labScenarioId} />
              </div>
            </div>
          </div>
        ) : (
          <>
            <aside className="max-h-72 w-full shrink-0 overflow-y-auto border-b border-border/50 lg:max-h-none lg:w-96 lg:border-r lg:border-b-0">
              <CategorizedList
                emptyLabel="Nothing in this view matches that search."
                rows={masterRows}
                selectedId={masterSelectedId}
                onSelect={(id) => setSelection({ view: selection.view, focus: id })}
              />
            </aside>

            <section className="min-w-0 flex-1 overflow-y-auto p-inset-lg sm:p-inset-xl">
              {selection.view === "tasks" && activeTask ? (
                <DetailShell
                  action={<OpenActionButton action={activeTask.open} onLab={openLab} />}
                  eyebrow={`${activeTask.category} · Task`}
                  markLabel={activeTask.title}
                  markSeed={activeTask.id}
                  summary={activeTask.summary}
                  title={activeTask.title}
                >
                  <div className="grid gap-stack-2xl sm:grid-cols-2">
                    <FactList items={activeTask.evidence} label="Evidence" />
                    <FactList items={activeTask.actions} label="Actions" />
                    <FactList items={activeTask.safety} label="Boundaries" />
                    <FactList items={activeTask.models} label="Models" />
                    <FactList items={activeTask.context} label="Context" />
                    <FactList items={activeTask.tools} label="Tools" />
                  </div>
                </DetailShell>
              ) : null}

              {selection.view === "models" && activeModel ? (
                <DetailShell
                  eyebrow={`${activeModel.provider} · Model`}
                  identity={
                    <p className="font-mono text-xs text-muted-foreground break-all">
                      {activeModel.id}
                    </p>
                  }
                  markLabel={activeModel.name}
                  markSeed={activeModel.id}
                  summary="Identity and catalog posture from the live ChatModels row. This view does not invent latency, cost, or quality scores."
                  title={activeModel.name}
                >
                  <div className="grid gap-stack-2xl sm:grid-cols-2">
                    <FactList items={[activeModel.provider]} label="Provider" />
                    <FactList
                      items={[
                        activeModel.picker ? "Shown in composer picker" : "Catalog-only pin",
                        activeModel.adminOnly ? "Admin-only selection" : "Available to members",
                        activeModel.supportsZeroDataRetention
                          ? "Supports zero-data retention"
                          : "No ZDR flag on this row",
                        activeModel.requiresZeroDataRetention
                          ? "Requires ZDR — cannot be turned off"
                          : "ZDR not forced by catalog",
                      ]}
                      label="Catalog facts"
                    />
                  </div>
                </DetailShell>
              ) : null}

              {selection.view === "tools" && activeTool ? (
                <DetailShell
                  eyebrow={`${activeTool.category} · Tool`}
                  identity={
                    <p className="font-mono text-xs text-muted-foreground break-all">
                      {activeTool.name}
                    </p>
                  }
                  markLabel={activeTool.label}
                  markSeed={activeTool.id}
                  summary={activeTool.purpose}
                  title={activeTool.label}
                >
                  <p className="rounded-xl border border-border/60 px-inset-md py-stack-md text-sm text-foreground/90">
                    <span className="font-medium">Available when: </span>
                    {activeTool.availableWhen}
                  </p>
                  <div className="grid gap-stack-2xl sm:grid-cols-2">
                    <FactList items={activeTool.evidence} label="Evidence" />
                    <FactList items={activeTool.actions} label="Actions" />
                    <FactList items={activeTool.safety} label="Boundaries" />
                    <FactList items={activeTool.surfaces} label="Surfaces" />
                  </div>
                </DetailShell>
              ) : null}

              {selection.view === "context" && activeContext ? (
                <DetailShell
                  eyebrow={`${activeContext.category} · Context`}
                  markLabel={activeContext.title}
                  markSeed={activeContext.id}
                  summary={activeContext.summary}
                  title={activeContext.title}
                >
                  <p className="text-sm text-foreground/90">
                    <span className="font-medium">How it arms: </span>
                    {activeContext.howArmed}
                  </p>
                  <div className="grid gap-stack-2xl sm:grid-cols-2">
                    <FactList items={activeContext.whatItCarries} label="What it carries" />
                    <FactList items={activeContext.safety} label="Boundaries" />
                  </div>
                </DetailShell>
              ) : null}

              {selection.view === "safety" && activeSafety ? (
                <DetailShell
                  eyebrow={`${activeSafety.category} · Safety`}
                  markLabel={activeSafety.title}
                  markSeed={activeSafety.id}
                  summary={activeSafety.summary}
                  title={activeSafety.title}
                >
                  <FactList items={activeSafety.appliesTo} label="Applies to" />
                </DetailShell>
              ) : null}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
