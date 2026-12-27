"use client";

import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { HelpCircle } from "lucide-react";

import { AdaptiveSandboxInput } from "./AdaptiveSandboxInput";
import { SandboxWorkspace } from "./SandboxWorkspace";
import { DebugTracePanel } from "./DebugTracePanel";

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
      "Predefined sample data (e.g. sample articles, session cards). No persistence. Use this to try a scenario with fixed seed data before running the real pipeline.",
  },
  {
    id: "ephemeral",
    label: "Ephemeral run",
    tooltip:
      "Only the result of your last run lives here—no fixture data. Use this to focus on run output and trace without the initial seed state.",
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

export function SandboxShell({
  initialScenarioId,
  navigation,
  embedded = false,
}: SandboxShellProps = {}) {
  const [activeScenarioId, setActiveScenarioId] = useState<string>(() =>
    resolveScenarioId(initialScenarioId)
  );
  const [environment, setEnvironment] = useState<SandboxEnvironment>(DEFAULT_ENVIRONMENT);

  useEffect(() => {
    const nextId = resolveScenarioId(initialScenarioId);

    if (!nextId) return;
    setActiveScenarioId((prev) => (prev === nextId ? prev : nextId));
  }, [initialScenarioId]);

  // A title result cannot be normalized or inspected by the branch scenario, even
  // for one render. Keep the environment and discard pending runs with the old view.
  return (
    <ScenarioRunner
      key={activeScenarioId}
      activeScenarioId={activeScenarioId}
      embedded={embedded}
      navigation={navigation}
      environment={environment}
      setActiveScenarioId={setActiveScenarioId}
      setEnvironment={setEnvironment}
    />
  );
}

function ScenarioRunner({
  activeScenarioId,
  embedded,
  navigation,
  environment,
  setActiveScenarioId,
  setEnvironment,
}: {
  activeScenarioId: string;
  embedded: boolean;
  navigation?: ReactNode;
  environment: SandboxEnvironment;
  setActiveScenarioId: (id: string) => void;
  setEnvironment: (environment: SandboxEnvironment) => void;
}) {
  const [runState, setRunState] = useState<unknown>(null);
  const [lastInput, setLastInput] = useState<unknown>(null);
  const [selectedFixtureIndex, setSelectedFixtureIndex] = useState(0);

  const activeScenario = useMemo(
    () => SANDBOX_SCENARIO_REGISTRY.find((s) => s.id === activeScenarioId) ?? null,
    [activeScenarioId]
  );

  const seedData = useMemo(
    () => (activeScenario ? activeScenario.getSeedData(environment) : null),
    [activeScenario, environment]
  );

  const trace = useMemo(() => {
    if (runState == null) return null;
    const r = runState as {
      trace?: {
        rawInput: unknown;
        modelOrFunction: string;
        latencyMs: number;
        error?: string;
        errorStack?: string;
        transformedPrompt?: string;
        intermediateOutputs?: Record<string, unknown>;
        normalizedProps?: unknown;
      };
    };

    return r?.trace ?? null;
  }, [runState]);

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
      setLastInput(input);
      try {
        const result = await activeScenario.run(input, seedData, environment);

        setRunState(result);
      } catch (err) {
        setRunState({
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
    [activeScenario, seedData, environment]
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
      buttonLabel="Generate"
      hybridOptions={hybridOptions}
      inputMode={activeScenario.inputMode}
      placeholder={
        activeScenario.inputMode === "chat"
          ? activeScenario.id === "rabbit-hole-refine"
            ? "Enter a question to refine…"
            : "Enter text or HTML for title…"
          : undefined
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
          <>
            <h2 className="mb-stack-md hidden px-inset-md text-xs font-medium uppercase tracking-wider text-muted-foreground @4xl:block">
              Lab scenarios
            </h2>
            {navigation}
            <div className="mt-stack-sm flex flex-wrap items-center justify-between gap-inline-sm border-t border-border/70 px-inset-sm text-sm @4xl:mt-stack-lg @4xl:pt-stack-sm">
              <label className="text-muted-foreground" htmlFor="sandbox-environment-select">
                Environment
              </label>
              {environmentSelect}
            </div>
          </>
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
        {artifact}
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
            <p>{INPUT_TOOLTIP}</p>
            <p>{DEBUG_PANEL_TOOLTIP}</p>
          </div>
        </details>
        <DebugTracePanel
          className="organic-focus-scope min-w-0 [&_button]:min-h-11"
          extra={debugExtra}
          trace={trace}
        />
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
