"use client";

import type { CacheState } from "@/lib/experiments/send-readiness/cache-model";
import type { AutoModelDomainShift } from "@/lib/llm/auto-model-router";

import { useCallback, useMemo, useRef, useState } from "react";

import { useHistoryCheck } from "../_lib/use-history-check";

import { formatClock, modelLabel, SendPlanPanel } from "./send-plan-panel";

import {
  LabPanel,
  PanelButton,
  PanelSection,
  RangeRow,
  ReadoutRow,
  SelectRow,
  ToggleRow,
} from "@/app/sandbox/prototypes/core-input/_components/lab-panel";
import { ComposerStage } from "@/app/sandbox/experiments/jev-typing/_components/composer-stage";
import { TelemetryTiles } from "@/app/sandbox/experiments/jev-typing/_components/telemetry-tiles";
import {
  formatMs,
  formatPct,
  formatUsd,
} from "@/app/sandbox/experiments/jev-typing/_lib/dashboard";
import { useDashboardTick } from "@/app/sandbox/experiments/jev-typing/_lib/use-dashboard-tick";
import { useFrameMeter } from "@/app/sandbox/experiments/jev-typing/_lib/use-frame-meter";
import {
  DEFAULT_SESSION_CONFIG,
  useAppliedDecision,
  useJevTypingSession,
} from "@/app/sandbox/experiments/jev-typing/_lib/use-jev-typing-session";
import { glass } from "@/components/design-system/primitives";
import Page from "@/components/layout/page";
import { PageContentFrame, PageNavBack } from "@/components/layout/page-content-frame";
import { normalizeDraft } from "@/lib/experiments/jev-typing/scheduler";
import {
  DEFAULT_CACHE_TTL_MS,
  planCompaction,
  planSend,
} from "@/lib/experiments/send-readiness/cache-model";
import { selectAutoRouteModelSync } from "@/lib/llm/auto-model-router";
import { getModelCost } from "@/lib/rate-limit/llm-cost";
import { cn } from "@/lib/utils";

const SESSION_CONFIG = { ...DEFAULT_SESSION_CONFIG, preset: "route" as const };
const MODEL_OPTIONS = [
  { value: "none", label: "New thread" },
  ...[
    "anthropic/claude-haiku-5.5",
    "anthropic/claude-sonnet-5.5",
    "anthropic/claude-opus-5.5",
    "google/gemini-3.5-flash-lite",
    "google/gemini-4-argon",
    "openai/gpt-6.2-astra",
  ].map((value) => ({ value, label: modelLabel(value) })),
];
const CONTEXT_RANGE = { min: 0, max: 200_000, step: 1_000 } as const;
const AGO_RANGE = { min: 0, max: 720, step: 1 } as const;
const TTL_RANGE = { min: 1, max: 60, step: 1 } as const;
const THRESHOLD_RANGE = { min: 5_000, max: 100_000, step: 5_000 } as const;
const SUMMARY_RANGE = { min: 500, max: 8_000, step: 500 } as const;
const HORIZON_RANGE = { min: 1, max: 20, step: 1 } as const;
const REPLY_RANGE = { min: 0, max: 4_000, step: 100 } as const;
const SEND_LOG_ROWS = 8;
/** Rough tokens per character for the draft's own contribution to context. */
const CHARS_PER_TOKEN = 4;
const MINUTE_MS = 60_000;

const NAV_CLEARANCE_CLASS =
  // design-guard: allow-next-line prototype one-off (owner, 2026-11-18): lab header clearance under the fixed controls
  "pt-[calc(5rem+env(safe-area-inset-top,0px))] md:pt-[calc(5rem+env(safe-area-inset-top,0px))]";

type Scenario = {
  contextTokens: number;
  lastModelId: string | null;
  /** performance.now() clock, same as the dashboard tick. */
  lastSendAt: number | null;
  ttlMin: Record<string, number>;
  sticky: boolean;
  thresholdTokens: number;
  summaryTokens: number;
  horizonTurns: number;
  replyTokens: number;
};

const DEFAULT_SCENARIO: Scenario = {
  contextTokens: 40_000,
  lastModelId: null,
  lastSendAt: null,
  ttlMin: Object.fromEntries(
    Object.entries(DEFAULT_CACHE_TTL_MS).map(([provider, ms]) => [provider, ms / MINUTE_MS])
  ),
  sticky: true,
  thresholdTokens: 30_000,
  summaryTokens: 2_000,
  horizonTurns: 5,
  replyTokens: 800,
};

type SendRecord = {
  id: number;
  modelId: string;
  cache: CacheState["kind"];
  /** The decision on screen matched the sent text: no wait at send. */
  ready: boolean;
  ageMs: number | null;
  compacted: boolean;
  costUsd: number;
};

function formatAgo(minutes: number): string {
  return minutes >= 60 ? `${(minutes / 60).toFixed(1)}h` : `${minutes}m`;
}

/**
 * Experiment #1: zero-wait routing on send. Jev classifies the draft's domain while you type,
 * Auto maps it to a model, and the plan prices the send against the prompt cache it is likely to
 * hit, including whether to compact the history first.
 */
export function SendReadinessExperiment() {
  const [scenario, setScenario] = useState<Scenario>(DEFAULT_SCENARIO);
  const [sends, setSends] = useState<SendRecord[]>([]);
  const session = useJevTypingSession(SESSION_CONFIG);
  const decision = useAppliedDecision(session.decisions);
  const frame = useFrameMeter();
  const { now, snapshot } = useDashboardTick(session.snapshot);
  const patch = (next: Partial<Scenario>) => setScenario((prev) => ({ ...prev, ...next }));

  const draft = decision?.text ?? "";
  const domain = (decision?.answers.find((answer) => answer.id === "domain")?.value ??
    null) as AutoModelDomainShift | null;
  const ttlMs = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(scenario.ttlMin).map(([provider, min]) => [provider, min * MINUTE_MS])
      ),
    [scenario.ttlMin]
  );
  const cacheScenario = {
    lastModelId: scenario.lastModelId,
    lastSendAt: scenario.lastSendAt,
    now,
    ttlMs,
  };
  const autoPickId = selectAutoRouteModelSync({
    text: draft,
    domainOverride: domain ?? undefined,
  }).routedModelId;
  const plan = planSend({
    autoPickId,
    contextTokens: scenario.contextTokens,
    scenario: cacheScenario,
    sticky: scenario.sticky,
    costOf: getModelCost,
  });
  const idleMs = scenario.lastSendAt == null ? null : now - scenario.lastSendAt;
  const compaction = planCompaction({
    chosen: plan.chosen,
    contextTokens: scenario.contextTokens,
    thresholdTokens: scenario.thresholdTokens,
    summaryTokens: scenario.summaryTokens,
    horizonTurns: scenario.horizonTurns,
    idleMs,
    cost: getModelCost(plan.chosen.modelId),
  });
  const history = useHistoryCheck(draft, compaction.pays);
  const { reset: resetHistory } = history;
  const compactNow = compaction.pays && (history.probability == null || history.probability < 0.5);

  // The send handler reads the latest plan without re-creating ComposerStage's callback.
  const latest = useRef({ plan, compactNow, compaction, decision, scenario });

  latest.current = { plan, compactNow, compaction, decision, scenario };

  const onSend = useCallback((text: string) => {
    const { plan, compactNow, compaction, decision, scenario } = latest.current;
    const at = performance.now();
    const ready = decision != null && normalizeDraft(decision.text) === normalizeDraft(text);
    // This send only: a compacted send pays the summary and one read of it, not the horizon.
    const sendCost = compactNow
      ? compaction.compactUsd - compaction.laterUsd
      : plan.chosen.costUsd;
    const base = compactNow ? scenario.summaryTokens : scenario.contextTokens;

    setSends((prev) =>
      [
        {
          id: at,
          modelId: plan.chosen.modelId,
          cache: plan.chosen.state.kind,
          ready,
          ageMs: decision ? at - decision.at : null,
          compacted: compactNow,
          costUsd: sendCost,
        },
        ...prev,
      ].slice(0, SEND_LOG_ROWS)
    );
    setScenario((prev) => ({
      ...prev,
      lastModelId: plan.chosen.modelId,
      lastSendAt: at,
      contextTokens: base + Math.ceil(text.length / CHARS_PER_TOKEN) + prev.replyTokens,
    }));
  }, []);

  const readyRate = sends.length ? sends.filter((s) => s.ready).length / sends.length : null;
  const savedMs = (snapshot?.p50Ms ?? 0) * sends.filter((s) => s.ready).length;
  const agoMin = idleMs == null ? 0 : Math.round(idleMs / MINUTE_MS);

  return (
    <Page className="items-stretch justify-start overflow-hidden">
      <div className="relative z-10 h-full min-h-0 w-full overflow-y-auto pb-20">
        <PageContentFrame className={NAV_CLEARANCE_CLASS} maxWidth="7xl">
          <PageNavBack className="mb-stack-lg" href="/sandbox/experiments">
            ← Experiments
          </PageNavBack>
          <h1 className="mb-stack-lg font-commissioner text-2xl font-light tracking-tight text-foreground">
            Send readiness
          </h1>

          <div className="flex flex-col gap-stack-lg">
            <TelemetryTiles frame={frame.current} snapshot={snapshot} />

            {/* design-guard: allow-next-line prototype one-off (owner, 2026-11-18): lab side panel width */}
            <div className="grid gap-stack-lg lg:grid-cols-[minmax(0,1fr)_19rem] lg:items-start">
              <div className="flex min-w-0 flex-col gap-stack-lg">
                <ComposerStage onSend={onSend} onTextChange={session.onTextChange} />
                <SendPlanPanel
                  compaction={compaction}
                  domain={domain}
                  historyNeed={history.probability}
                  plan={plan}
                  ready={decision != null}
                  ttlFor={(modelId) => ttlMs[modelId.split("/")[0] ?? ""] ?? MINUTE_MS}
                />
                <SendLog sends={sends} />
              </div>

              <aside className="lg:sticky lg:top-2">
                <LabPanel>
                  <PanelSection title="Thread">
                    <RangeRow
                      format={(tokens) => `${Math.round(tokens / 1000)}k tok`}
                      label="Context"
                      max={CONTEXT_RANGE.max}
                      min={CONTEXT_RANGE.min}
                      step={CONTEXT_RANGE.step}
                      value={scenario.contextTokens}
                      onChange={(contextTokens) => patch({ contextTokens })}
                    />
                    <SelectRow
                      label="Last model"
                      options={MODEL_OPTIONS}
                      value={scenario.lastModelId ?? "none"}
                      onChange={(value) =>
                        patch(
                          value === "none"
                            ? { lastModelId: null, lastSendAt: null }
                            : { lastModelId: value, lastSendAt: scenario.lastSendAt ?? now }
                        )
                      }
                    />
                    {scenario.lastSendAt != null ? (
                      <RangeRow
                        format={formatAgo}
                        label="Last send"
                        max={AGO_RANGE.max}
                        min={AGO_RANGE.min}
                        step={AGO_RANGE.step}
                        value={Math.min(agoMin, AGO_RANGE.max)}
                        onChange={(min) => patch({ lastSendAt: now - min * MINUTE_MS })}
                      />
                    ) : null}
                    <RangeRow
                      format={(tokens) => `${tokens} tok`}
                      label="Reply adds"
                      max={REPLY_RANGE.max}
                      min={REPLY_RANGE.min}
                      step={REPLY_RANGE.step}
                      value={scenario.replyTokens}
                      onChange={(replyTokens) => patch({ replyTokens })}
                    />
                    <ToggleRow
                      checked={scenario.sticky}
                      label="Sticky"
                      onCheckedChange={(sticky) => patch({ sticky })}
                    />
                  </PanelSection>
                  <PanelSection title="Cache TTL">
                    {Object.entries(scenario.ttlMin).map(([provider, min]) => (
                      <RangeRow
                        key={provider}
                        format={(value) => formatClock(value * MINUTE_MS)}
                        label={provider}
                        max={TTL_RANGE.max}
                        min={TTL_RANGE.min}
                        step={TTL_RANGE.step}
                        value={min}
                        onChange={(value) =>
                          patch({ ttlMin: { ...scenario.ttlMin, [provider]: value } })
                        }
                      />
                    ))}
                  </PanelSection>
                  <PanelSection title="Compaction">
                    <RangeRow
                      format={(tokens) => `${Math.round(tokens / 1000)}k tok`}
                      label="From"
                      max={THRESHOLD_RANGE.max}
                      min={THRESHOLD_RANGE.min}
                      step={THRESHOLD_RANGE.step}
                      value={scenario.thresholdTokens}
                      onChange={(thresholdTokens) => patch({ thresholdTokens })}
                    />
                    <RangeRow
                      format={(tokens) => `${tokens} tok`}
                      label="Summary"
                      max={SUMMARY_RANGE.max}
                      min={SUMMARY_RANGE.min}
                      step={SUMMARY_RANGE.step}
                      value={scenario.summaryTokens}
                      onChange={(summaryTokens) => patch({ summaryTokens })}
                    />
                    <RangeRow
                      format={(turns) => `${turns} sends`}
                      label="Horizon"
                      max={HORIZON_RANGE.max}
                      min={HORIZON_RANGE.min}
                      step={HORIZON_RANGE.step}
                      value={scenario.horizonTurns}
                      onChange={(horizonTurns) => patch({ horizonTurns })}
                    />
                    <ReadoutRow
                      label="History checks"
                      value={`${history.calls} · ${formatUsd(history.costUsd)}`}
                    />
                  </PanelSection>
                  <PanelSection title="At send">
                    <ReadoutRow label="Ready" value={formatPct(readyRate)} />
                    <ReadoutRow label="Wait saved" value={formatMs(savedMs)} />
                    <PanelButton
                      onClick={() => {
                        setScenario(DEFAULT_SCENARIO);
                        setSends([]);
                        resetHistory();
                        session.reset();
                      }}
                    >
                      Reset
                    </PanelButton>
                  </PanelSection>
                </LabPanel>
              </aside>
            </div>
          </div>
        </PageContentFrame>
      </div>
    </Page>
  );
}

function SendLog({ sends }: { sends: SendRecord[] }) {
  return (
    <div className={cn(glass({ border: "all" }), "rounded-2xl p-inset-md")}>
      <table className="w-full table-fixed font-mono text-2xs tabular-nums">
        <thead className="text-muted-foreground">
          <tr className="text-left uppercase tracking-wide">
            <th className="w-1/3 pb-1 font-normal">Model</th>
            <th className="pb-1 font-normal">Cache</th>
            <th className="pb-1 font-normal">Ready</th>
            <th className="pb-1 font-normal">Compact</th>
            <th className="pb-1 text-right font-normal">Input $</th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: SEND_LOG_ROWS }, (_, index) => sends[index] ?? null).map(
            (send, index) => (
              <tr key={send?.id ?? `empty-${index}`} className="border-t border-border/40">
                <td className="truncate py-1 pr-2 font-sans text-xs">
                  {send ? modelLabel(send.modelId) : "—"}
                </td>
                <td className="py-1">{send?.cache ?? ""}</td>
                <td className="py-1">
                  {send ? (send.ready ? `0 ms · ${formatMs(send.ageMs)} old` : "wait") : ""}
                </td>
                <td className="py-1">{send ? (send.compacted ? "yes" : "no") : ""}</td>
                <td className="py-1 text-right">{send ? formatUsd(send.costUsd) : ""}</td>
              </tr>
            )
          )}
        </tbody>
      </table>
    </div>
  );
}
