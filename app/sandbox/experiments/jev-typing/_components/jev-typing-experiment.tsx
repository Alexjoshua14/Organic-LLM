"use client";

import type { SessionConfig } from "../_lib/use-jev-typing-session";
import type { SendKey, ThreadLine, TipId } from "@/lib/experiments/jev-typing/tips/types";
import type { TelemetrySnapshot } from "@/lib/experiments/jev-typing/telemetry";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { DASHBOARD_TICK_MS } from "../_lib/dashboard";
import { useFrameMeter } from "../_lib/use-frame-meter";
import { DEFAULT_SESSION_CONFIG, useJevTypingSession } from "../_lib/use-jev-typing-session";
import { requestSend, useTipEngine } from "../_lib/use-tip-engine";

import { ComposerStage } from "./composer-stage";
import { DecisionPanel } from "./decision-panel";
import { RequestTimeline } from "./request-timeline";
import { TelemetryTiles } from "./telemetry-tiles";
import { TipSlot } from "./tip-slot";
import { TipsPanel } from "./tips-panel";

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
import { LAB_THREAD } from "@/app/sandbox/prototypes/core-input/_lib/lab-messages";
import { JEV_TYPING_PRESETS } from "@/lib/experiments/jev-typing/questions";
import { TIP_IDS } from "@/lib/experiments/jev-typing/tips/types";

const RATE_RANGE = { min: 1, max: 20, step: 1 } as const;
const IN_FLIGHT_RANGE = { min: 1, max: 8, step: 1 } as const;
const PRESET_OPTIONS = JEV_TYPING_PRESETS.map((value) => ({ value, label: value }));
const THRESHOLD_RANGE = { min: 0.5, max: 0.95, step: 0.05 } as const;
const SEND_KEY_OPTIONS = [
  { value: "enter", label: "Enter" },
  { value: "shift-enter", label: "Shift+Enter" },
] as const satisfies readonly { value: SendKey; label: string }[];
/** The CoreInput lab's sample thread stands in as "the current thread" for the off-topic tip. */
const THREAD: ThreadLine[] = LAB_THREAD.map(({ role, text }) => ({ role, text }));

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
  const [enabledTips, setEnabledTips] = useState<ReadonlySet<TipId>>(() => new Set(TIP_IDS));
  const [threshold, setThreshold] = useState(0.6);
  const [sendKey, setSendKey] = useState<SendKey>("enter");
  const stageRef = useRef<HTMLDivElement>(null);
  const session = useJevTypingSession(config);
  const tipConfig = useMemo(
    () => ({ enabled: enabledTips, threshold, sendKey, thread: THREAD }),
    [enabledTips, threshold, sendKey]
  );
  const tips = useTipEngine(tipConfig, stageRef);
  const frame = useFrameMeter();
  const { now, snapshot } = useDashboardTick(session.snapshot);
  const patch = (next: Partial<SessionConfig>) => setConfig((prev) => ({ ...prev, ...next }));
  const { onTextChange: streamText } = session;

  const onTextChange = useCallback(
    (text: string) => {
      streamText(text);
      tips.setDraft(text);
    },
    [streamText, tips]
  );

  const onTipAction = useCallback((_tipId: string, actionId: string) => {
    if (actionId === "use-enter") setSendKey("enter");
    if (actionId === "send-rough") requestSend(stageRef.current?.querySelector("form") ?? null);
  }, []);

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
                <div className="flex flex-col gap-stack-xs">
                  <TipSlot engine={tips} onAction={onTipAction} />
                  <div ref={stageRef}>
                    <ComposerStage onTextChange={onTextChange} />
                  </div>
                </div>
                <DecisionPanel
                  preset={config.preset}
                  store={session.decisions}
                  textRef={session.textRef}
                />
                <TipsPanel
                  enabled={enabledTips}
                  engine={tips}
                  onToggle={(id, on) =>
                    setEnabledTips((prev) => {
                      const next = new Set(prev);

                      if (on) next.add(id);
                      else next.delete(id);

                      return next;
                    })
                  }
                />
                <RequestTimeline lanes={config.maxInFlight} now={now} snapshot={snapshot} />
              </div>

              <aside className="lg:sticky lg:top-2">
                <LabPanel>
                  <PanelSection title="Stream">
                    <ToggleRow
                      checked={!config.paused}
                      label="On"
                      onCheckedChange={(on) => patch({ paused: !on })}
                    />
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
                      checked={config.wordGate}
                      label="Word gate"
                      onCheckedChange={(wordGate) => patch({ wordGate })}
                    />
                    <ToggleRow
                      checked={config.cache}
                      label="Cache"
                      onCheckedChange={(cache) => patch({ cache })}
                    />
                    <ToggleRow
                      checked={config.abortSuperseded}
                      label="Abort superseded"
                      onCheckedChange={(abortSuperseded) => patch({ abortSuperseded })}
                    />
                    <SegmentedRow
                      label="Questions"
                      options={PRESET_OPTIONS}
                      value={config.preset}
                      onChange={(preset) => patch({ preset })}
                    />
                    <PanelButton onClick={session.reset}>Reset stream</PanelButton>
                  </PanelSection>
                  <PanelSection title="Tips">
                    <RangeRow
                      format={(value) => value.toFixed(2)}
                      label="Show at"
                      max={THRESHOLD_RANGE.max}
                      min={THRESHOLD_RANGE.min}
                      step={THRESHOLD_RANGE.step}
                      value={threshold}
                      onChange={setThreshold}
                    />
                    <SegmentedRow
                      label="Send key"
                      options={SEND_KEY_OPTIONS}
                      value={sendKey}
                      onChange={setSendKey}
                    />
                    <PanelButton onClick={() => tips.resetDismissed()}>
                      Bring back dismissed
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
