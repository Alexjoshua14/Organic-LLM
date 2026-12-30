"use client";

import type { KeyboardEvent } from "react";

import { useCallback, useMemo, useRef, useState } from "react";

import {
  LabPanel,
  PanelButton,
  PanelSection,
  ReadoutRow,
  SelectRow,
  ToggleRow,
} from "@/app/sandbox/prototypes/core-input/_components/lab-panel";
import { ComposerStage } from "@/app/sandbox/experiments/jev-typing/_components/composer-stage";
import { DecisionPanel } from "@/app/sandbox/experiments/jev-typing/_components/decision-panel";
import { TelemetryTiles } from "@/app/sandbox/experiments/jev-typing/_components/telemetry-tiles";
import { formatPct } from "@/app/sandbox/experiments/jev-typing/_lib/dashboard";
import { useDashboardTick } from "@/app/sandbox/experiments/jev-typing/_lib/use-dashboard-tick";
import { useFrameMeter } from "@/app/sandbox/experiments/jev-typing/_lib/use-frame-meter";
import {
  DEFAULT_SESSION_CONFIG,
  useJevTypingSession,
} from "@/app/sandbox/experiments/jev-typing/_lib/use-jev-typing-session";
import { glass } from "@/components/design-system/primitives";
import Page from "@/components/layout/page";
import { PageContentFrame, PageNavBack } from "@/components/layout/page-content-frame";
import { MIN_DRAFT_CHARS, normalizeDraft } from "@/lib/experiments/jev-typing/scheduler";
import { isQueueEnter } from "@/lib/experiments/steer-or-queue/queue-enter";
import {
  DRAFT_MARKER,
  framedStreamDraft,
  STREAM_FIXTURES,
  type StreamAction,
  type StreamFixtureId,
} from "@/lib/experiments/steer-or-queue/fixtures";
import { cn } from "@/lib/utils";

const SESSION_CONFIG = { ...DEFAULT_SESSION_CONFIG, preset: "stream" as const };
const FIXTURE_OPTIONS = STREAM_FIXTURES.map(({ id, label }) => ({ value: id, label }));
const LOG_ROWS = 8;

const NAV_CLEARANCE_CLASS =
  // design-guard: allow-next-line prototype one-off (owner, 2026-11-18): lab header clearance under the fixed controls
  "pt-[calc(5rem+env(safe-area-inset-top,0px))] md:pt-[calc(5rem+env(safe-area-inset-top,0px))]";

type Verdict = {
  id: number;
  draft: string;
  actual: StreamAction;
  /** Jev's pick for this exact draft, or null when no decision had landed for it yet. */
  predicted: StreamAction | null;
  probability: number | null;
};

/**
 * Experiment #4: typing while a reply streams. Jev decides, as you type, whether the draft should
 * steer the reply now or queue behind it; what you then do (CoreInput's steer, or Enter, which
 * CoreInput holds while streaming) is the label it is scored against.
 */
export function SteerOrQueueExperiment() {
  const [fixtureId, setFixtureId] = useState<StreamFixtureId>(STREAM_FIXTURES[0].id);
  const [streaming, setStreaming] = useState(true);
  const [verdicts, setVerdicts] = useState<Verdict[]>([]);
  const [inject, setInject] = useState<{ id: number; text: string } | null>(null);
  const session = useJevTypingSession(SESSION_CONFIG);
  const frame = useFrameMeter();
  const { snapshot } = useDashboardTick(session.snapshot);
  const fixture = STREAM_FIXTURES.find((f) => f.id === fixtureId) ?? STREAM_FIXTURES[0];
  const fixtureRef = useRef(fixture);
  // The composer's text as typed, before framing: what a queued Enter is labelled with.
  const draftRef = useRef("");

  fixtureRef.current = fixture;

  const { onTextChange: push } = session;
  const onTextChange = useCallback(
    (text: string) => {
      draftRef.current = text;
      // Below the scheduler's minimum the framing alone would still be sent: send nothing.
      push(text.trim().length < MIN_DRAFT_CHARS ? "" : framedStreamDraft(fixtureRef.current, text));
    },
    [push]
  );

  const record = useCallback(
    (actual: StreamAction, text: string) => {
      const draft = text.trim();

      if (!draft) return;
      const decision = session.decisions.get();
      const decidedDraft = decision?.text.split(DRAFT_MARKER).at(-1) ?? null;
      const answer = decision?.answers.find((a) => a.id === "action");
      const matches =
        decidedDraft != null && normalizeDraft(decidedDraft) === normalizeDraft(draft);

      setVerdicts((prev) =>
        [
          {
            id: performance.now(),
            draft,
            actual,
            predicted: matches && answer ? (answer.value as StreamAction) : null,
            probability:
              matches && answer
                ? (answer.options.find((o) => o.key === answer.value)?.probability ?? null)
                : null,
          },
          ...prev,
        ].slice(0, LOG_ROWS * 4)
      );
      setInject({ id: performance.now(), text: "" });
    },
    [session.decisions]
  );

  const onSteer = useCallback((text: string) => record("steer", text), [record]);

  // CoreInput holds a plain Enter while a reply streams; here that Enter is the "queue" label.
  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    const { key, shiftKey, metaKey, ctrlKey, altKey, target } = event;

    if (
      !streaming ||
      !isQueueEnter({
        key,
        shiftKey,
        metaKey,
        ctrlKey,
        altKey,
        target,
        isComposing: event.nativeEvent.isComposing,
      })
    ) {
      return;
    }
    record("queue", draftRef.current);
  };

  const scored = verdicts.filter((v) => v.predicted != null);
  const accuracy = scored.length
    ? scored.filter((v) => v.predicted === v.actual).length / scored.length
    : null;
  const coverage = verdicts.length ? scored.length / verdicts.length : null;
  const pinnedStatus = useMemo(() => (streaming ? ("streaming" as const) : null), [streaming]);

  return (
    <Page className="items-stretch justify-start overflow-hidden">
      <div className="relative z-10 h-full min-h-0 w-full overflow-y-auto pb-20">
        <PageContentFrame className={NAV_CLEARANCE_CLASS} maxWidth="7xl">
          <PageNavBack className="mb-stack-lg" href="/sandbox/experiments">
            ← Experiments
          </PageNavBack>
          <h1 className="mb-stack-lg font-commissioner text-2xl font-light tracking-tight text-foreground">
            Steer or queue
          </h1>

          <div className="flex flex-col gap-stack-lg">
            <TelemetryTiles frame={frame.current} snapshot={snapshot} />

            {/* design-guard: allow-next-line prototype one-off (owner, 2026-11-18): lab side panel width */}
            <div className="grid gap-stack-lg lg:grid-cols-[minmax(0,1fr)_19rem] lg:items-start">
              <div className="flex min-w-0 flex-col gap-stack-lg">
                <div
                  className={cn(
                    glass({ border: "all" }),
                    "flex flex-col gap-stack-sm rounded-2xl p-inset-md text-sm"
                  )}
                >
                  <p className="text-muted-foreground">{fixture.ask}</p>
                  <p className="text-foreground">
                    {fixture.reply}
                    {streaming ? (
                      <span className="ml-1 inline-block animate-pulse motion-reduce:animate-none">
                        ▍
                      </span>
                    ) : null}
                  </p>
                </div>
                <div onKeyDownCapture={onKeyDownCapture}>
                  <ComposerStage
                    composerInject={inject}
                    pinnedStatus={pinnedStatus}
                    onSecondarySubmit={onSteer}
                    onTextChange={onTextChange}
                  />
                </div>
                <DecisionPanel
                  preset="stream"
                  store={session.decisions}
                  textRef={session.textRef}
                />
                <VerdictLog verdicts={verdicts} />
              </div>

              <aside className="lg:sticky lg:top-2">
                <LabPanel>
                  <PanelSection title="Reply">
                    <ToggleRow
                      checked={streaming}
                      label="Streaming"
                      onCheckedChange={setStreaming}
                    />
                    <SelectRow
                      label="Fixture"
                      options={FIXTURE_OPTIONS}
                      value={fixtureId}
                      onChange={setFixtureId}
                    />
                  </PanelSection>
                  <PanelSection title="Score">
                    <ReadoutRow label="Labelled" value={verdicts.length} />
                    <ReadoutRow label="Decided in time" value={formatPct(coverage)} />
                    <ReadoutRow label="Accuracy" value={formatPct(accuracy)} />
                    <PanelButton
                      onClick={() => {
                        setVerdicts([]);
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

function VerdictLog({ verdicts }: { verdicts: Verdict[] }) {
  return (
    <div className={cn(glass({ border: "all" }), "rounded-2xl p-inset-md")}>
      <table className="w-full table-fixed font-mono text-2xs tabular-nums">
        <thead className="text-muted-foreground">
          <tr className="text-left uppercase tracking-wide">
            <th className="pb-1 font-normal">Draft</th>
            <th className="w-20 pb-1 font-normal">Jev</th>
            <th className="w-14 pb-1 font-normal">You</th>
            <th className="w-8 pb-1 text-right font-normal" />
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: LOG_ROWS }, (_, index) => verdicts[index] ?? null).map(
            (v, index) => (
              <tr key={v?.id ?? `empty-${index}`} className="border-t border-border/40">
                <td className="truncate py-1 pr-2 font-sans text-xs">{v?.draft ?? "—"}</td>
                <td className="py-1">
                  {v
                    ? v.predicted
                      ? `${v.predicted} ${Math.round((v.probability ?? 0) * 100)}`
                      : "late"
                    : ""}
                </td>
                <td className="py-1">{v?.actual ?? ""}</td>
                <td
                  className={cn(
                    "py-1 text-right",
                    v?.predicted && v.predicted !== v.actual
                      ? "text-foreground"
                      : "text-muted-foreground"
                  )}
                >
                  {v?.predicted ? (v.predicted === v.actual ? "✓" : "✗") : ""}
                </td>
              </tr>
            )
          )}
        </tbody>
      </table>
    </div>
  );
}
