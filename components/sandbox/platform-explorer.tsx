"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowUpRight, FlaskConical } from "lucide-react";

import { SandboxShell } from "@/components/sandbox/SandboxShell";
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
  listPlatformModels,
  parsePlatformView,
  resolvePlatformOpenHref,
} from "@/lib/sandbox/platform-catalog";
import { SANDBOX_SCENARIO_REGISTRY } from "@/lib/sandbox/scenarios";
import { cn } from "@/lib/utils";

type ExplorerSelection = {
  view: PlatformView;
  focus: string | null;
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
    <section className="space-y-stack-xs">
      <h3 className="text-2xs font-medium uppercase tracking-widest text-muted-foreground">
        {label}
      </h3>
      <ul className="space-y-stack-xs text-sm text-foreground/90">
        {items.map((item) => (
          <li key={item} className="flex gap-inline-sm">
            <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-foreground/40" />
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
        className="organic-focus organic-lumen-interactive inline-flex min-h-11 items-center gap-inline-sm rounded-lg border border-border/70 px-inset-lg text-sm text-foreground"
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
      className="organic-focus organic-lumen-interactive inline-flex min-h-11 items-center gap-inline-sm rounded-lg border border-border/70 px-inset-lg text-sm text-foreground"
      href={href}
    >
      {action.label}
      <ArrowUpRight aria-hidden className="size-4" />
    </Link>
  );
}

function ListButton({
  selected,
  title,
  subtitle,
  onSelect,
}: {
  selected: boolean;
  title: string;
  subtitle?: string;
  onSelect: () => void;
}) {
  return (
    <button
      aria-current={selected ? "true" : undefined}
      className={cn(
        "organic-focus organic-lumen-interactive w-full rounded-lg px-inset-md py-stack-sm text-left transition-colors motion-reduce:transition-none",
        selected
          ? "bg-foreground/10 text-foreground"
          : "text-muted-foreground hover:text-foreground"
      )}
      type="button"
      onClick={onSelect}
    >
      <span className="block text-sm font-medium text-foreground">{title}</span>
      {subtitle ? (
        <span className="mt-stack-xs block text-xs text-muted-foreground line-clamp-2">
          {subtitle}
        </span>
      ) : null}
    </button>
  );
}

export function PlatformExplorer() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const navId = useId();
  const models = useMemo(() => listPlatformModels(), []);
  const labScenarios = useMemo(
    () =>
      SANDBOX_SCENARIO_REGISTRY.map((scenario) => ({
        id: scenario.id,
        label: scenario.label,
        description: scenario.description,
      })),
    []
  );

  const selection = useMemo(() => readSelection(searchParams), [searchParams]);
  const [labScenarioId, setLabScenarioId] = useState<string | undefined>(undefined);

  const setSelection = useCallback(
    (next: ExplorerSelection) => {
      const params = new URLSearchParams(searchParams.toString());

      params.set("view", next.view);
      if (next.focus) params.set("focus", next.focus);
      else params.delete("focus");
      const query = params.toString();

      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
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

  const activeTask =
    findPlatformTask(selection.focus) ??
    (selection.view === "tasks" ? PLATFORM_TASKS[0] : undefined);
  const activeTool =
    findPlatformTool(selection.focus) ??
    (selection.view === "tools" ? PLATFORM_TOOLS[0] : undefined);
  const activeContext =
    PLATFORM_CONTEXT_SOURCES.find((item) => item.id === selection.focus) ??
    (selection.view === "context" ? PLATFORM_CONTEXT_SOURCES[0] : undefined);
  const activeSafety =
    PLATFORM_SAFETY_FACTS.find((item) => item.id === selection.focus) ??
    (selection.view === "safety" ? PLATFORM_SAFETY_FACTS[0] : undefined);
  const activeModel =
    models.find((item) => item.id === selection.focus) ??
    (selection.view === "models" ? models[0] : undefined);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 space-y-stack-md border-b border-border/60 px-inset-lg py-stack-lg sm:px-inset-xl">
        <div className="flex flex-wrap items-center gap-inline-md">
          <Link
            className="organic-focus organic-lumen-interactive inline-flex min-h-11 items-center gap-inline-sm rounded-lg px-inset-sm text-sm text-muted-foreground hover:text-foreground"
            href="/sandbox"
          >
            <ArrowLeft aria-hidden className="size-4" />
            Sandbox
          </Link>
          <p className="text-2xs font-medium uppercase tracking-widest text-muted-foreground">
            Admin · Platform
          </p>
        </div>
        <div className="max-w-3xl space-y-stack-sm">
          <h1 className="text-2xl font-medium tracking-tight text-foreground sm:text-3xl">
            Platform
          </h1>
          <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
            A working map of Organic as a harness — tasks you can run, models and tools that
            actually arm, the context a turn can see, the safety gates already in force, and a lab
            for real Rabbit Hole pipelines.
          </p>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <nav
          aria-label="Platform explorer"
          className="shrink-0 border-b border-border/60 lg:w-56 lg:border-b-0 lg:border-r"
        >
          <ul
            className="flex gap-inline-sm overflow-x-auto px-inset-md py-stack-sm lg:flex-col lg:gap-stack-xs lg:overflow-visible lg:px-inset-sm lg:py-stack-md"
            id={navId}
          >
            {PLATFORM_VIEWS.map((view) => {
              const meta = PLATFORM_VIEW_META[view];
              const selected = selection.view === view;

              return (
                <li key={view} className="shrink-0 lg:w-full">
                  <button
                    aria-current={selected ? "page" : undefined}
                    className={cn(
                      "organic-focus organic-lumen-interactive min-h-11 rounded-lg px-inset-md py-stack-sm text-left text-sm transition-colors motion-reduce:transition-none",
                      selected
                        ? "bg-foreground/10 text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                    type="button"
                    onClick={() => setSelection({ view, focus: null })}
                  >
                    <span className="block font-medium">{meta.label}</span>
                    <span className="mt-stack-xs hidden text-xs text-muted-foreground lg:block">
                      {meta.blurb}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {selection.view === "lab" ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="shrink-0 space-y-stack-sm border-b border-border/50 px-inset-lg py-stack-md">
                <p className="text-sm text-muted-foreground">
                  {PLATFORM_VIEW_META.lab.blurb} Pick a scenario here or jump from a task.
                </p>
                <div className="flex flex-wrap gap-inline-sm">
                  {labScenarios.map((scenario) => (
                    <button
                      key={scenario.id}
                      className={cn(
                        "organic-focus organic-lumen-interactive min-h-11 rounded-lg border px-inset-md text-sm",
                        labScenarioId === scenario.id
                          ? "border-foreground/40 text-foreground"
                          : "border-border/70 text-muted-foreground hover:text-foreground"
                      )}
                      type="button"
                      onClick={() => openLab(scenario.id)}
                    >
                      {scenario.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-hidden">
                <SandboxShell initialScenarioId={labScenarioId} />
              </div>
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
              <aside className="max-h-64 w-full shrink-0 overflow-y-auto border-b border-border/50 p-inset-sm lg:max-h-none lg:w-72 lg:border-b-0 lg:border-r">
                {selection.view === "tasks"
                  ? PLATFORM_TASKS.map((task) => (
                      <ListButton
                        key={task.id}
                        selected={activeTask?.id === task.id}
                        subtitle={task.summary}
                        title={task.title}
                        onSelect={() => setSelection({ view: "tasks", focus: task.id })}
                      />
                    ))
                  : null}
                {selection.view === "models"
                  ? models.map((model) => (
                      <ListButton
                        key={model.id}
                        selected={activeModel?.id === model.id}
                        subtitle={`${model.provider}${model.adminOnly ? " · admin" : ""}`}
                        title={model.name}
                        onSelect={() => setSelection({ view: "models", focus: model.id })}
                      />
                    ))
                  : null}
                {selection.view === "tools"
                  ? PLATFORM_TOOLS.map((tool) => (
                      <ListButton
                        key={tool.id}
                        selected={activeTool?.id === tool.id}
                        subtitle={tool.purpose}
                        title={tool.name}
                        onSelect={() => setSelection({ view: "tools", focus: tool.id })}
                      />
                    ))
                  : null}
                {selection.view === "context"
                  ? PLATFORM_CONTEXT_SOURCES.map((source) => (
                      <ListButton
                        key={source.id}
                        selected={activeContext?.id === source.id}
                        subtitle={source.summary}
                        title={source.title}
                        onSelect={() => setSelection({ view: "context", focus: source.id })}
                      />
                    ))
                  : null}
                {selection.view === "safety"
                  ? PLATFORM_SAFETY_FACTS.map((fact) => (
                      <ListButton
                        key={fact.id}
                        selected={activeSafety?.id === fact.id}
                        subtitle={fact.summary}
                        title={fact.title}
                        onSelect={() => setSelection({ view: "safety", focus: fact.id })}
                      />
                    ))
                  : null}
              </aside>

              <section className="min-w-0 flex-1 overflow-y-auto p-inset-lg sm:p-inset-xl">
                {selection.view === "tasks" && activeTask ? (
                  <article className="mx-auto max-w-2xl space-y-stack-2xl">
                    <div className="space-y-stack-sm">
                      <p className="text-2xs font-medium uppercase tracking-widest text-muted-foreground">
                        Task
                      </p>
                      <h2 className="text-xl font-medium text-foreground sm:text-2xl">
                        {activeTask.title}
                      </h2>
                      <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
                        {activeTask.summary}
                      </p>
                    </div>
                    <div className="grid gap-stack-2xl sm:grid-cols-2">
                      <FactList items={activeTask.evidence} label="Evidence" />
                      <FactList items={activeTask.actions} label="Actions" />
                      <FactList items={activeTask.safety} label="Safety" />
                      <FactList items={activeTask.models} label="Models" />
                      <FactList items={activeTask.context} label="Context" />
                      <FactList items={activeTask.tools} label="Tools" />
                    </div>
                    <OpenActionButton action={activeTask.open} onLab={openLab} />
                  </article>
                ) : null}

                {selection.view === "models" && activeModel ? (
                  <article className="mx-auto max-w-2xl space-y-stack-2xl">
                    <div className="space-y-stack-sm">
                      <p className="text-2xs font-medium uppercase tracking-widest text-muted-foreground">
                        Model
                      </p>
                      <h2 className="text-xl font-medium text-foreground sm:text-2xl">
                        {activeModel.name}
                      </h2>
                      <p className="font-mono text-sm text-muted-foreground">{activeModel.id}</p>
                    </div>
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
                    <p className="text-sm text-muted-foreground">
                      Rows come from the live ChatModels catalog. This view does not invent latency,
                      cost, or quality scores.
                    </p>
                  </article>
                ) : null}

                {selection.view === "tools" && activeTool ? (
                  <article className="mx-auto max-w-2xl space-y-stack-2xl">
                    <div className="space-y-stack-sm">
                      <p className="text-2xs font-medium uppercase tracking-widest text-muted-foreground">
                        Tool
                      </p>
                      <h2 className="text-xl font-medium text-foreground sm:text-2xl">
                        {activeTool.name}
                      </h2>
                      <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
                        {activeTool.purpose}
                      </p>
                    </div>
                    <p className="rounded-lg border border-border/60 px-inset-md py-stack-md text-sm text-foreground/90">
                      <span className="font-medium">Available when: </span>
                      {activeTool.availableWhen}
                    </p>
                    <div className="grid gap-stack-2xl sm:grid-cols-2">
                      <FactList items={activeTool.evidence} label="Evidence" />
                      <FactList items={activeTool.actions} label="Actions" />
                      <FactList items={activeTool.safety} label="Safety" />
                      <FactList items={activeTool.surfaces} label="Surfaces" />
                    </div>
                  </article>
                ) : null}

                {selection.view === "context" && activeContext ? (
                  <article className="mx-auto max-w-2xl space-y-stack-2xl">
                    <div className="space-y-stack-sm">
                      <p className="text-2xs font-medium uppercase tracking-widest text-muted-foreground">
                        Context
                      </p>
                      <h2 className="text-xl font-medium text-foreground sm:text-2xl">
                        {activeContext.title}
                      </h2>
                      <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
                        {activeContext.summary}
                      </p>
                    </div>
                    <p className="text-sm text-foreground/90">
                      <span className="font-medium">How it arms: </span>
                      {activeContext.howArmed}
                    </p>
                    <div className="grid gap-stack-2xl sm:grid-cols-2">
                      <FactList items={activeContext.whatItCarries} label="What it carries" />
                      <FactList items={activeContext.safety} label="Safety" />
                    </div>
                  </article>
                ) : null}

                {selection.view === "safety" && activeSafety ? (
                  <article className="mx-auto max-w-2xl space-y-stack-2xl">
                    <div className="space-y-stack-sm">
                      <p className="text-2xs font-medium uppercase tracking-widest text-muted-foreground">
                        Safety
                      </p>
                      <h2 className="text-xl font-medium text-foreground sm:text-2xl">
                        {activeSafety.title}
                      </h2>
                      <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
                        {activeSafety.summary}
                      </p>
                    </div>
                    <FactList items={activeSafety.appliesTo} label="Applies to" />
                  </article>
                ) : null}
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
