"use client";

import type { PauseInput, PolicyResult, TurnEndConfig } from "@/lib/experiments/turn-end/score";
import type { TurnScriptId } from "@/lib/experiments/turn-end/scripts";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  LabPanel,
  PanelButton,
  PanelSection,
  RangeRow,
  ReadoutRow,
  SelectRow,
} from "@/app/sandbox/prototypes/core-input/_components/lab-panel";
import { TelemetryTiles } from "@/app/sandbox/experiments/jev-typing/_components/telemetry-tiles";
import { formatMs, formatPct } from "@/app/sandbox/experiments/jev-typing/_lib/dashboard";
import { useDashboardTick } from "@/app/sandbox/experiments/jev-typing/_lib/use-dashboard-tick";
import { useFrameMeter } from "@/app/sandbox/experiments/jev-typing/_lib/use-frame-meter";
import {
  DEFAULT_SESSION_CONFIG,
  useJevTypingSession,
} from "@/app/sandbox/experiments/jev-typing/_lib/use-jev-typing-session";
import { glass } from "@/components/design-system/primitives";
import Page from "@/components/layout/page";
import { PageContentFrame, PageNavBack } from "@/components/layout/page-content-frame";
import { normalizeDraft } from "@/lib/experiments/jev-typing/scheduler";
import { scoreJev, scoreSilence, summarize } from "@/lib/experiments/turn-end/score";
import { TURN_SCRIPTS } from "@/lib/experiments/turn-end/scripts";
import { cn } from "@/lib/utils";

// No answer cache: a replayed script would hit it at once and every answer would "land" at 0 ms.
const SESSION_CONFIG = { ...DEFAULT_SESSION_CONFIG, preset: "turn-end" as const, cache: false };
const SCRIPT_OPTIONS = TURN_SCRIPTS.map(({ id, label }) => ({ value: id, label }));
const WORD_RANGE = { min: 120, max: 400, step: 20 } as const;
const SILENCE_RANGE = { min: 200, max: 1500, step: 50 } as const;
const FALLBACK_RANGE = { min: 800, max: 4000, step: 100 } as const;
const THRESHOLD_RANGE = { min: 0.5, max: 0.95, step: 0.05 } as const;
/** Starting silence threshold: the usual server VAD default. Unverified for Speak's session. */
const DEFAULT_SILENCE_MS = 500;
const DEFAULT_FALLBACK_MS = 2_000;
const DEFAULT_WORD_MS = 220;
/** After an open-ended last pause, wait this much past the slower policy before scoring it. */
const FINAL_PAUSE_MARGIN_MS = 200;

const NAV_CLEARANCE_CLASS =
  // design-guard: allow-next-line prototype one-off (owner, 2026-11-18): lab header clearance under the fixed controls
  "pt-[calc(5rem+env(safe-area-inset-top,0px))] md:pt-[calc(5rem+env(safe-area-inset-top,0px))]";

type PauseRow = PauseInput & { segment: number };
type Landing = { probability: number; at: number };

/**
 * Experiment #5: voice end of turn. A scripted transcript streams word by word, Jev answers
 * p(done) as it grows, and each labelled pause is scored for a silence threshold and for Jev.
 * No microphone, no audio: the transcript is all Jev would see.
 */
export function TurnEndExperiment() {
  const [scriptId, setScriptId] = useState<TurnScriptId>(TURN_SCRIPTS[0].id);
  const [wordMs, setWordMs] = useState(DEFAULT_WORD_MS);
  const [config, setConfig] = useState<TurnEndConfig>({
    silenceMs: DEFAULT_SILENCE_MS,
    fallbackMs: DEFAULT_FALLBACK_MS,
    threshold: 0.7,
  });
  const [spoken, setSpoken] = useState<{ segment: number; words: number }>({
    segment: -1,
    words: 0,
  });
  const [rows, setRows] = useState<PauseRow[]>([]);
  const [playing, setPlaying] = useState(false);
  const session = useJevTypingSession(SESSION_CONFIG);
  const frame = useFrameMeter();
  const { snapshot } = useDashboardTick(session.snapshot);
  const script = TURN_SCRIPTS.find((s) => s.id === scriptId) ?? TURN_SCRIPTS[0];
  const timers = useRef<number[]>([]);
  const landings = useRef(new Map<string, Landing>());
  const live = useRef({ config, wordMs });

  live.current = { config, wordMs };

  // Every applied answer, by transcript, so a pause can look up when its own answer landed.
  useEffect(() => {
    const unsubscribe = session.decisions.subscribe(() => {
      const decision = session.decisions.get();
      const done = decision?.answers.find((a) => a.id === "done");
      const probability = done?.options.find((o) => o.key === "true")?.probability;

      if (decision && probability != null) {
        landings.current.set(normalizeDraft(decision.text), { probability, at: decision.at });
      }
    });

    return () => {
      unsubscribe();
    };
  }, [session.decisions]);

  const stop = useCallback(() => {
    for (const id of timers.current) window.clearTimeout(id);
    timers.current = [];
    setPlaying(false);
  }, []);

  useEffect(() => stop, [stop]);

  const play = useCallback(() => {
    stop();
    landings.current.clear();
    setRows([]);
    setPlaying(true);
    session.onTextChange("");

    const { config, wordMs } = live.current;
    const at = (ms: number, fn: () => void) => timers.current.push(window.setTimeout(fn, ms));
    let t = 0;
    let transcript = "";

    script.segments.forEach((segment, index) => {
      const words = segment.text.split(" ");

      words.forEach((word, w) => {
        t += wordMs;
        at(t, () => {
          transcript = transcript ? `${transcript} ${word}` : word;
          setSpoken({ segment: index, words: w + 1 });
          // A finished word is a boundary: the trailing space lets the word gate send at once.
          session.onTextChange(`${transcript} `);
        });
      });

      const wait =
        segment.pauseMs ?? Math.max(config.fallbackMs, config.silenceMs) + FINAL_PAUSE_MARGIN_MS;

      at(t, () => {
        const pauseStart = performance.now();
        const key = normalizeDraft(transcript);

        at(wait, () => {
          const landing = landings.current.get(key);

          setRows((prev) => [
            ...prev,
            {
              segment: index,
              label: segment.label,
              pauseMs: segment.pauseMs,
              probability: landing?.probability ?? null,
              landedMs: landing ? Math.max(0, landing.at - pauseStart) : null,
            },
          ]);
          if (segment.pauseMs == null) setPlaying(false);
        });
      });
      t += wait;
    });
  }, [script, session, stop]);

  const scored = rows.map((row) => ({
    row,
    silence: scoreSilence(row, config),
    jev: scoreJev(row, config),
  }));
  const silenceSummary = summarize(scored.map((s) => ({ label: s.row.label, result: s.silence })));
  const jevSummary = summarize(scored.map((s) => ({ label: s.row.label, result: s.jev })));
  const patch = (next: Partial<TurnEndConfig>) => setConfig((prev) => ({ ...prev, ...next }));

  return (
    <Page className="items-stretch justify-start overflow-hidden">
      <div className="relative z-10 h-full min-h-0 w-full overflow-y-auto pb-20">
        <PageContentFrame className={NAV_CLEARANCE_CLASS} maxWidth="7xl">
          <PageNavBack className="mb-stack-lg" href="/sandbox/experiments">
            ← Experiments
          </PageNavBack>
          <h1 className="mb-stack-lg font-commissioner text-2xl font-light tracking-tight text-foreground">
            Turn end
          </h1>

          <div className="flex flex-col gap-stack-lg">
            <TelemetryTiles frame={frame.current} snapshot={snapshot} />

            {/* design-guard: allow-next-line prototype one-off (owner, 2026-11-18): lab side panel width */}
            <div className="grid gap-stack-lg lg:grid-cols-[minmax(0,1fr)_19rem] lg:items-start">
              <div className="flex min-w-0 flex-col gap-stack-lg">
                <div
                  className={cn(
                    glass({ border: "all" }),
                    "flex min-h-24 flex-wrap items-center gap-x-inline-sm gap-y-stack-xs rounded-2xl p-inset-md text-base"
                  )}
                >
                  {script.segments.map((segment, index) => {
                    const words = segment.text.split(" ");
                    const shown =
                      index < spoken.segment
                        ? words.length
                        : index === spoken.segment
                          ? spoken.words
                          : 0;
                    const score = scored.find((s) => s.row.segment === index);

                    return (
                      <span key={index} className="contents">
                        {words.map((word, w) => (
                          <span
                            key={w}
                            className={cn(
                              "transition-opacity duration-150 motion-reduce:transition-none",
                              w < shown ? "text-foreground" : "text-muted-foreground/30"
                            )}
                          >
                            {word}
                          </span>
                        ))}
                        <PauseChip
                          jev={score?.jev ?? null}
                          label={segment.label}
                          pauseMs={segment.pauseMs}
                          silence={score?.silence ?? null}
                        />
                      </span>
                    );
                  })}
                </div>
                <PauseTable scored={scored} />
              </div>

              <aside className="lg:sticky lg:top-2">
                <LabPanel>
                  <PanelSection title="Script">
                    <SelectRow
                      label="Turn"
                      options={SCRIPT_OPTIONS}
                      value={scriptId}
                      onChange={(id) => {
                        stop();
                        setScriptId(id);
                        setSpoken({ segment: -1, words: 0 });
                        setRows([]);
                      }}
                    />
                    <RangeRow
                      format={(ms) => `${ms} ms`}
                      label="Per word"
                      max={WORD_RANGE.max}
                      min={WORD_RANGE.min}
                      step={WORD_RANGE.step}
                      value={wordMs}
                      onChange={setWordMs}
                    />
                    <PanelButton onClick={playing ? stop : play}>
                      {playing ? "Stop" : "Play"}
                    </PanelButton>
                  </PanelSection>
                  <PanelSection title="Policies">
                    <RangeRow
                      format={(ms) => `${ms} ms`}
                      label="Silence"
                      max={SILENCE_RANGE.max}
                      min={SILENCE_RANGE.min}
                      step={SILENCE_RANGE.step}
                      value={config.silenceMs}
                      onChange={(silenceMs) => patch({ silenceMs })}
                    />
                    <RangeRow
                      format={(value) => value.toFixed(2)}
                      label="Jev at"
                      max={THRESHOLD_RANGE.max}
                      min={THRESHOLD_RANGE.min}
                      step={THRESHOLD_RANGE.step}
                      value={config.threshold}
                      onChange={(threshold) => patch({ threshold })}
                    />
                    <RangeRow
                      format={(ms) => `${ms} ms`}
                      label="Jev fallback"
                      max={FALLBACK_RANGE.max}
                      min={FALLBACK_RANGE.min}
                      step={FALLBACK_RANGE.step}
                      value={config.fallbackMs}
                      onChange={(fallbackMs) => patch({ fallbackMs })}
                    />
                  </PanelSection>
                  <PanelSection title="Silence">
                    <ReadoutRow label="Accuracy" value={formatPct(silenceSummary.accuracy)} />
                    <ReadoutRow label="Cut off" value={silenceSummary.cuts} />
                    <ReadoutRow label="Reply after" value={formatMs(silenceSummary.meanEndMs)} />
                  </PanelSection>
                  <PanelSection title="Jev">
                    <ReadoutRow label="Accuracy" value={formatPct(jevSummary.accuracy)} />
                    <ReadoutRow label="Cut off" value={jevSummary.cuts} />
                    <ReadoutRow label="Reply after" value={formatMs(jevSummary.meanEndMs)} />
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

function mark(result: PolicyResult | null): string {
  return result ? (result.correct ? "✓" : "✗") : "·";
}

function PauseChip({
  label,
  pauseMs,
  silence,
  jev,
}: {
  label: "mid" | "done";
  pauseMs: number | null;
  silence: PolicyResult | null;
  jev: PolicyResult | null;
}) {
  return (
    <span className="inline-flex items-center gap-inline-xs rounded-full border border-border/50 px-2 py-0.5 font-mono text-2xs tabular-nums text-muted-foreground">
      {label === "done" ? "done" : `${pauseMs} ms`}
      <span title="Silence">{mark(silence)}</span>
      <span className="text-foreground" title="Jev">
        {mark(jev)}
      </span>
    </span>
  );
}

function PauseTable({
  scored,
}: {
  scored: { row: PauseRow; silence: PolicyResult; jev: PolicyResult }[];
}) {
  const ends = (r: PolicyResult) => (r.endsAtMs == null ? "holds" : `ends ${formatMs(r.endsAtMs)}`);

  return (
    <div className={cn(glass({ border: "all" }), "rounded-2xl p-inset-md")}>
      <table className="w-full table-fixed font-mono text-2xs tabular-nums">
        <thead className="text-muted-foreground">
          <tr className="text-left uppercase tracking-wide">
            <th className="w-16 pb-1 font-normal">Pause</th>
            <th className="w-16 pb-1 font-normal">Label</th>
            <th className="pb-1 font-normal">Silence</th>
            <th className="w-16 pb-1 font-normal">p(done)</th>
            <th className="w-16 pb-1 font-normal">Landed</th>
            <th className="pb-1 font-normal">Jev</th>
          </tr>
        </thead>
        <tbody>
          {scored.map(({ row, silence, jev }) => (
            <tr key={row.segment} className="border-t border-border/40">
              <td className="py-1">{row.pauseMs == null ? "end" : `${row.pauseMs} ms`}</td>
              <td className="py-1">{row.label}</td>
              <td
                className={cn(
                  "py-1",
                  silence.correct ? "text-muted-foreground" : "text-foreground"
                )}
              >
                {mark(silence)} {ends(silence)}
              </td>
              <td className="py-1">
                {row.probability == null ? "—" : Math.round(row.probability * 100)}
              </td>
              <td className="py-1">{row.landedMs == null ? "late" : formatMs(row.landedMs)}</td>
              <td className={cn("py-1", jev.correct ? "text-muted-foreground" : "text-foreground")}>
                {mark(jev)} {ends(jev)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
