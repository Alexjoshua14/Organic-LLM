"use client";

import type { SessionConfig } from "../_lib/use-jev-typing-session";
import type { TelemetrySnapshot } from "@/lib/experiments/jev-typing/telemetry";

import { useEffect, useState } from "react";

import { DASHBOARD_TICK_MS } from "../_lib/dashboard";
import { useFrameMeter } from "../_lib/use-frame-meter";
import { DEFAULT_SESSION_CONFIG, useJevTypingSession } from "../_lib/use-jev-typing-session";

import { ComposerStage } from "./composer-stage";
import { DecisionPanel } from "./decision-panel";
import { RequestTimeline } from "./request-timeline";
import { TelemetryTiles } from "./telemetry-tiles";

import {
  LabPanel,
  PanelButton,
  PanelSection,
  RangeRow,
  SegmentedRow,
  ToggleRow,
} from "@/app/sandbox/prototypes/core-input/_components/lab-panel";
import Page from "@/components/layout/page";
import { PageContentFrame, PageNavBack } from "@/components/layout/page-content-frame";
import { JEV_TYPING_PRESETS } from "@/lib/experiments/jev-typing/questions";

const RATE_RANGE = { min: 1, max: 20, step: 1 } as const;
const IN_FLIGHT_RANGE = { min: 1, max: 8, step: 1 } as const;
const PRESET_OPTIONS = JEV_TYPING_PRESETS.map((value) => ({ value, label: value }));

/** Clear the fixed control cluster, same as the CoreInput lab. */
const NAV_CLEARANCE_CLASS =
  // design-guard: allow-next-line prototype one-off (owner, 2026-11-18): lab header clearance under the fixed controls
  "pt-[calc(5rem+env(safe-area-inset-top,0px))] md:pt-[calc(5rem+env(safe-area-inset-top,0px))]";

/** Re-reads telemetry and the frame meter on the dashboard tick; the composer is not involved. */
function useDashboardTick(snapshot: (now: number) => TelemetrySnapshot | null) {
  const [tick, setTick] = useState<{ now: number; snapshot: TelemetrySnapshot | null }>({
    now: 0,
    snapshot: null,
  });

  useEffect(() => {
    const read = () => {
      const now = performance.now();

      setTick({ now, snapshot: snapshot(now) });
    };

    read();
    const id = window.setInterval(read, DASHBOARD_TICK_MS);

    return () => window.clearInterval(id);
  }, [snapshot]);

  return tick;
}

export function JevTypingExperiment() {
  const [config, setConfig] = useState<SessionConfig>(DEFAULT_SESSION_CONFIG);
  const session = useJevTypingSession(config);
  const frame = useFrameMeter();
  const { now, snapshot } = useDashboardTick(session.snapshot);
  const patch = (next: Partial<SessionConfig>) => setConfig((prev) => ({ ...prev, ...next }));

  return (
    <Page className="items-stretch justify-start overflow-hidden">
      <div className="relative z-10 h-full min-h-0 w-full overflow-y-auto pb-20">
        <PageContentFrame className={NAV_CLEARANCE_CLASS} maxWidth="7xl">
          <PageNavBack className="mb-stack-lg" href="/sandbox/experiments">
            ← Experiments
          </PageNavBack>
          <h1 className="mb-stack-lg font-commissioner text-2xl font-light tracking-tight text-foreground">
            Jev × CoreInput
          </h1>

          <div className="flex flex-col gap-stack-lg">
            <TelemetryTiles frame={frame.current} snapshot={snapshot} />

            {/* design-guard: allow-next-line prototype one-off (owner, 2026-11-18): lab side panel width */}
            <div className="grid gap-stack-lg lg:grid-cols-[minmax(0,1fr)_19rem] lg:items-start">
              <div className="flex min-w-0 flex-col gap-stack-lg">
                <ComposerStage onTextChange={session.onTextChange} />
                <DecisionPanel store={session.decisions} textRef={session.textRef} />
                <RequestTimeline now={now} snapshot={snapshot} />
              </div>

              <aside className="lg:sticky lg:top-2">
                <LabPanel>
                  <PanelSection title="Scheduler">
                    <RangeRow
                      format={(hz) => `${hz} Hz`}
                      label="Rate cap"
                      max={RATE_RANGE.max}
                      min={RATE_RANGE.min}
                      step={RATE_RANGE.step}
                      value={config.rateHz}
                      onChange={(rateHz) => patch({ rateHz })}
                    />
                    <RangeRow
                      label="In flight"
                      max={IN_FLIGHT_RANGE.max}
                      min={IN_FLIGHT_RANGE.min}
                      step={IN_FLIGHT_RANGE.step}
                      value={config.maxInFlight}
                      onChange={(maxInFlight) => patch({ maxInFlight })}
                    />
                    <ToggleRow
                      checked={config.abortSuperseded}
                      label="Abort superseded"
                      onCheckedChange={(abortSuperseded) => patch({ abortSuperseded })}
                    />
                    <ToggleRow
                      checked={config.paused}
                      label="Pause"
                      onCheckedChange={(paused) => patch({ paused })}
                    />
                  </PanelSection>
                  <PanelSection title="Questions">
                    <SegmentedRow
                      label="Set"
                      options={PRESET_OPTIONS}
                      value={config.preset}
                      onChange={(preset) => patch({ preset })}
                    />
                  </PanelSection>
                  <PanelButton onClick={session.reset}>Reset session</PanelButton>
                </LabPanel>
              </aside>
            </div>
          </div>
        </PageContentFrame>
      </div>
    </Page>
  );
}
