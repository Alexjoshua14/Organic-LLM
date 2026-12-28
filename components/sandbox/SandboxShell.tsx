"use client";

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HelpCircle } from "lucide-react";

import { AdaptiveSandboxInput } from "./AdaptiveSandboxInput";
import { SandboxWorkspace } from "./SandboxWorkspace";
import { DebugTracePanel } from "./DebugTracePanel";

import type { PipelineTrace } from "@/lib/sandbox/pipelines/trace";
import { SANDBOX_SCENARIO_REGISTRY } from "@/lib/sandbox/scenarios";
import {
  DEFAULT_ENVIRONMENT,
  createFixtureEnvironment,
  createEphemeralEnvironment,
  type SandboxEnvironment,
} from "@/lib/sandbox/environment";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/third-party/ui/tooltip";
import { cn } from "@/lib/utils";

const SCENARIO_IDS = SANDBOX_SCENARIO_REGISTRY.map((s) => s.id);
const ENVIRONMENTS: {
  id: SandboxEnvironment["type"];
  label: string;
  tooltip: string;
}[] = [
  {
    id: "fixture",
    label: "Fixture",
    tooltip:
      "Start with sample articles, a session card or a path through a topic. Sending still runs the live pipeline.",
  },
  {
    id: "ephemeral",
    label: "Ephemeral run",
    tooltip: "Start without sample context. Only the latest run and trace are kept in this view.",
  },
];

const SCENARIO_TOOLTIP =
  "Each scenario tests a specific pipeline (e.g. title generation, branch suggestions). Pick one to change what you run and what appears in the center stage.";

const CENTER_STAGE_TOOLTIP =
  "The artifact from the current scenario appears here—e.g. a session card, branch list, or original vs refined text. It shows seed data first, then updates with real results after you run.";

const DEBUG_PANEL_TOOLTIP =
  "Raw input, transformed prompt, model/function used, token usage, latency, and errors for the last run. Expand to inspect or debug.";

const INPUT_TOOLTIP =
  "Run the current scenario: type and send (chat) or pick options and click Generate (hybrid). Results appear in the center stage and in Debug / trace.";

function resolveScenarioId(candidate: string | undefined): string {
  if (candidate && SCENARIO_IDS.includes(candidate)) return candidate;

  return SCENARIO_IDS[0] ?? "";
}

export type SandboxShellProps = {
  /** Optional scenario id from Platform Explorer deep links. */
  initialScenarioId?: string;
  /** Explorer supplies the scenario navigation, description and scroll container. */
  embedded?: boolean;
  navigation?: ReactNode;
};

type ScenarioRun = {
  input: unknown;
  pending?: boolean;
  result?: unknown;
  trace?: PipelineTrace;
};

export function SandboxShell({
  initialScenarioId,
  navigation,
  embedded = false,
}: SandboxShellProps = {}) {
  const [scenarioId, setActiveScenarioId] = useState(() => resolveScenarioId(initialScenarioId));
  const activeScenarioId = embedded ? resolveScenarioId(initialScenarioId) : scenarioId;
  const [environment, setEnvironment] = useState<SandboxEnvironment>(DEFAULT_ENVIRONMENT);
  const [selectedFixtureIndex, setSelectedFixtureIndex] = useState(0);
  const [runs, setRuns] = useState<Record<string, ScenarioRun>>({});
  const drafts = useRef<Record<string, string>>({});
  const injectionId = useRef(0);
  const [articleDraft, setArticleDraft] = useState<{ id: number; text: string }>();
  // A late response belongs to the scenario and environment that started the call.
  const runKey = activeScenarioId + ":" + environment.type;
  const run = runs[runKey];
  const runState = run?.result;
  const lastInput = run?.input;
  const trace = run?.trace ?? null;
  const rememberDraft = useCallback(
    (text: string) => {
      drafts.current[runKey] = text;
      setArticleDraft(undefined);
    },
    [runKey]
  );

  useEffect(() => {
    setActiveScenarioId(resolveScenarioId(initialScenarioId));
  }, [initialScenarioId]);

  const activeScenario = useMemo(
    () => SANDBOX_SCENARIO_REGISTRY.find((s) => s.id === activeScenarioId) ?? null,
    [activeScenarioId]
  );

  const seedData = useMemo(
    () => (activeScenario ? activeScenario.getSeedData(environment) : null),
    [activeScenario, environment]
  );

  const debugExtra = useMemo(() => {
    if (!activeScenario?.getDebugData || lastInput == null || runState == null) return undefined;
    const raw = runState as { trace?: { latencyMs: number } };
    const timings = { latencyMs: raw?.trace?.latencyMs ?? 0 };
    const data = activeScenario.getDebugData(lastInput, runState, timings);
    const rest = Object.fromEntries(Object.entries(data).filter(([key]) => key !== "trace"));

    return Object.keys(rest).length > 0 ? rest : undefined;
  }, [activeScenario, lastInput, runState]);

  const handleSubmit = useCallback(
    async (input: unknown) => {
      if (!activeScenario || seedData == null) return;
      function update(next: ScenarioRun) {
        setRuns((prev) => ({ ...prev, [runKey]: next }));
      }

      update({ input, pending: true });
      try {
        const result = await activeScenario.run(input, seedData, environment);
        const trace = (result as { trace?: PipelineTrace })?.trace;

        update({ input, result, trace });
      } catch (err) {
        update({
          input,
          trace: {
            rawInput: input,
            modelOrFunction: "scenario.run",
            latencyMs: 0,
            error: err instanceof Error ? err.message : String(err),
            errorStack: err instanceof Error ? err.stack : undefined,
          },
        });
      }
    },
    [activeScenario, seedData, environment, runKey]
  );

  const hybridOptions = useMemo(() => {
    if (!activeScenario || activeScenario.inputMode !== "hybrid" || seedData == null)
      return undefined;
    const seed = seedData as {
      articles?: { id: string; title: string; content: string }[];
    };
    const articles = seed.articles ?? [];

    if (articles.length === 0) return undefined;

    return {
      articles: [...articles],
      selectedIndex: selectedFixtureIndex,
      onSelectedIndexChange: setSelectedFixtureIndex,
      rootQuestion: undefined as string | undefined,
      pathHistory: undefined as string | undefined,
    };
  }, [activeScenario, seedData, selectedFixtureIndex]);

  const envStatusLabel = useMemo(() => {
    if (environment.type === "fixture" && environment.state && "label" in environment.state) {
      return (environment.state as { label?: string }).label ?? "Fixture";
    }
    if (environment.type === "ephemeral") return "Ephemeral run";

    return environment.type;
  }, [environment]);

  if (!activeScenario) {
    return (
      <div className="p-8 text-muted-foreground">No scenario selected. Registry may be empty.</div>
    );
  }

  const normalizedResult =
    runState != null && "trace" in (runState as object)
      ? activeScenario.normalize(runState)
      : undefined;

  const environmentSelect = (
    <select
      className={cn(
        "rounded-md border border-border bg-card px-3 py-1.5 text-sm text-foreground",
        embedded &&
          "organic-lumen-field min-h-11 max-w-full rounded-xl border-transparent bg-transparent px-inset-sm focus-visible:outline-hidden focus-visible:font-medium"
      )}
      id="sandbox-environment-select"
      value={environment.type}
      onChange={(e) => {
        const t = e.target.value as SandboxEnvironment["type"];

        setEnvironment(
          t === "fixture"
            ? createFixtureEnvironment("rabbit-holes", "Rabbit Holes fixtures")
            : createEphemeralEnvironment()
        );
      }}
    >
      {ENVIRONMENTS.map((env) => (
        <option key={env.id} title={env.tooltip} value={env.id}>
          {env.label}
        </option>
      ))}
    </select>
  );
  const artifact = activeScenario.render({
    seedData,
    normalizedResult,
    runState: runState ?? undefined,
    lastInput: lastInput ?? undefined,
  });
  const input = (
    <AdaptiveSandboxInput
      key={runKey}
      lab={embedded}
      initialDraft={drafts.current[runKey]}
      onDraftChange={rememberDraft}
      composerInject={hybridOptions && environment.type === "fixture" ? articleDraft : undefined}
      disabled={run?.pending}
      status={run?.pending ? "submitted" : trace?.error ? "error" : "ready"}
      buttonLabel="Generate"
      hybridOptions={hybridOptions}
      inputMode={activeScenario.inputMode}
      placeholder={
        activeScenario.inputMode === "chat"
          ? activeScenario.id === "rabbit-hole-refine"
            ? "Enter a question to refine…"
            : "Enter text or HTML for title…"
          : "Enter article text for suggestions…"
      }
      onSubmit={handleSubmit}
    />
  );
  const actions = activeScenario.actions != null && activeScenario.actions.length > 0 && (
    <div className="p-4 border-t border-border">
      <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">
        Scenario actions
      </h3>
      <div className="flex flex-col gap-2">
        {activeScenario.actions.map((action) => (
          <button
            key={action.id}
            className={cn(
              "text-sm px-3 py-1.5 rounded-md",
              embedded
                ? "organic-lumen-interactive organic-lumen-field min-h-11 focus-visible:outline-hidden"
                : action.kind === "destructive"
                  ? "text-destructive hover:bg-destructive/10"
                  : "text-foreground hover:bg-muted"
            )}
            type="button"
            onClick={() => action.run(environment, seedData, runState)}
          >
            {action.label}
          </button>
        ))}
      </div>
    </div>
  );

  if (embedded) {
    return (
      <SandboxWorkspace
        sidebar={
          <div className="@2xl:@max-4xl:grid @2xl:@max-4xl:grid-cols-2 @2xl:@max-4xl:items-start @2xl:@max-4xl:gap-inline-lg">
            <h2 className="mb-stack-md hidden px-inset-md text-xs font-medium uppercase tracking-wider text-muted-foreground @4xl:block">
              Lab scenarios
            </h2>
            {navigation}
            <div className="mt-stack-sm flex flex-wrap items-center justify-between gap-inline-sm border-t border-border/70 px-inset-sm text-sm @2xl:@max-4xl:mt-0 @2xl:@max-4xl:justify-end @2xl:@max-4xl:border-t-0 @4xl:mt-stack-lg @4xl:pt-stack-sm">
              <label className="text-muted-foreground" htmlFor="sandbox-environment-select">
                Environment
              </label>
              {environmentSelect}
            </div>
          </div>
        }
        composer={input}
      >
        <header className="space-y-stack-xs">
          <h2
            aria-live="polite"
            className="font-commissioner text-2xl font-medium tracking-tight @6xl:text-3xl"
          >
            {activeScenario.label}
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {activeScenario.description}
          </p>
        </header>
        {hybridOptions && environment.type === "fixture" && (
          <div className="flex flex-wrap items-center gap-inline-sm">
            <label className="text-sm text-muted-foreground" htmlFor="sandbox-article">
              Article context
            </label>
            <select
              id="sandbox-article"
              className="organic-lumen-field min-h-11 min-w-0 max-w-full flex-1 rounded-xl border border-border bg-card px-inset-md text-sm focus-visible:outline-hidden"
              disabled={run?.pending}
              value={selectedFixtureIndex}
              onChange={(event) => setSelectedFixtureIndex(Number(event.target.value))}
            >
              {hybridOptions.articles.map((article, index) => (
                <option key={article.id} value={index}>
                  {article.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="organic-lumen-interactive organic-lumen-field min-h-11 rounded-xl px-inset-md text-sm font-medium focus-visible:outline-hidden"
              disabled={run?.pending}
              onClick={() =>
                setArticleDraft({
                  id: ++injectionId.current,
                  text: hybridOptions.articles[selectedFixtureIndex].content,
                })
              }
            >
              Use article
            </button>
          </div>
        )}
        <div aria-live="polite" className="space-y-stack-md">
          {run?.pending && (
            <p role="status" className="text-sm text-muted-foreground">
              Running {activeScenario.label.toLowerCase()}…
            </p>
          )}
          {trace?.error && (
            <p role="alert" className="text-sm text-destructive">
              {trace.error}
            </p>
          )}
          {artifact}
        </div>
        <details className="group">
          <summary className="organic-lumen-interactive organic-lumen-field flex min-h-11 cursor-pointer items-center gap-inline-sm rounded-xl px-inset-md text-sm font-medium focus-visible:outline-hidden">
            <HelpCircle aria-hidden className="size-4" />
            Lab guide
          </summary>
          <div className="space-y-stack-sm px-inset-md text-sm leading-relaxed text-muted-foreground">
            {ENVIRONMENTS.map((env) => (
              <p key={env.id}>
                <strong>{env.label}</strong> · {env.tooltip}
              </p>
            ))}
            <p>
              Send text to the selected pipeline. Use article loads editable sample text for branch
              suggestions. The pipeline sets its own model and effort.
            </p>
            <p>{DEBUG_PANEL_TOOLTIP}</p>
          </div>
        </details>
        {trace && (
          <DebugTracePanel
            key={runKey}
            initiallyCollapsed
            className="organic-focus-scope min-w-0 [&_button]:min-h-11"
            extra={debugExtra}
            trace={trace}
          />
        )}
        {actions}
      </SandboxWorkspace>
    );
  }

  return (
    <div className="flex flex-col h-full">
      {/* Scenario selector */}
      <header className="shrink-0 border-b border-border px-4 py-3 flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2">
          <label
            className="text-sm font-medium text-muted-foreground flex items-center gap-1"
            htmlFor="sandbox-scenario-select"
          >
            Scenario
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex cursor-help text-muted-foreground hover:text-foreground">
                  <HelpCircle aria-hidden size={14} />
                </span>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs" side="bottom">
                {SCENARIO_TOOLTIP}
              </TooltipContent>
            </Tooltip>
          </label>
          <select
            className="rounded-md border border-border bg-card px-3 py-1.5 text-sm text-foreground"
            id="sandbox-scenario-select"
            value={activeScenarioId}
            onChange={(e) => setActiveScenarioId(e.target.value)}
          >
            {SANDBOX_SCENARIO_REGISTRY.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <label
            className="text-sm font-medium text-muted-foreground flex items-center gap-1"
            htmlFor="sandbox-environment-select"
          >
            Environment
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex cursor-help text-muted-foreground hover:text-foreground">
                  <HelpCircle aria-hidden size={14} />
                </span>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs" side="bottom">
                <span className="block font-medium mb-1">Fixture vs Ephemeral</span>
                <ul className="list-disc list-inside space-y-0.5 text-left">
                  <li>
                    <strong>Fixture:</strong> Predefined sample data. No persistence.
                  </li>
                  <li>
                    <strong>Ephemeral:</strong> Only your last run result; no seed data.
                  </li>
                </ul>
              </TooltipContent>
            </Tooltip>
          </label>
          {environmentSelect}
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="text-xs text-muted-foreground cursor-help border-b border-dotted border-muted-foreground">
                {envStatusLabel}
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs" side="bottom">
              {ENVIRONMENTS.find((e) => e.id === environment.type)?.tooltip ??
                "Current environment. Change the dropdown to switch."}
            </TooltipContent>
          </Tooltip>
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <p className="text-sm text-muted-foreground max-w-md truncate cursor-help">
              {activeScenario.description}
            </p>
          </TooltipTrigger>
          <TooltipContent className="max-w-sm" side="bottom">
            {activeScenario.description}
          </TooltipContent>
        </Tooltip>
      </header>

      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* Center stage + input */}
        <div className="flex-1 flex flex-col min-h-0 p-4 gap-4 overflow-auto">
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              Center stage
            </span>
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex cursor-help text-muted-foreground hover:text-foreground">
                  <HelpCircle aria-hidden size={12} />
                </span>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs" side="bottom">
                {CENTER_STAGE_TOOLTIP}
              </TooltipContent>
            </Tooltip>
          </div>
          <section
            className={cn(
              "flex-1 flex flex-col items-center justify-start min-h-[200px]",
              "rounded-lg border border-border bg-muted/20 p-6"
            )}
          >
            {artifact}
          </section>
          <section className="shrink-0 flex flex-col items-center gap-1.5">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                Input
              </span>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex cursor-help text-muted-foreground hover:text-foreground">
                    <HelpCircle aria-hidden size={12} />
                  </span>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs" side="top">
                  {INPUT_TOOLTIP}
                </TooltipContent>
              </Tooltip>
            </div>
            {input}
          </section>
        </div>

        {/* Debug panel + scenario actions */}
        <aside className="w-full lg:w-80 shrink-0 border-l border-border flex flex-col overflow-hidden">
          <div className="p-4 overflow-auto">
            <DebugTracePanel extra={debugExtra} headerTooltip={DEBUG_PANEL_TOOLTIP} trace={trace} />
          </div>
          {actions}
        </aside>
      </div>
    </div>
  );
}
