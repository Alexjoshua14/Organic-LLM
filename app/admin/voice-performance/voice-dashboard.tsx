"use client";

import type { PerfRange } from "@/lib/perf/summary-core";
import type { VoiceTimingSeries } from "@/lib/admin/voice-performance";
import type { SpeakBackgroundMetric } from "@/lib/speak/background-metrics";

import Link from "next/link";
import { AudioLines, Clock3, TimerOff, Wrench, type LucideIcon } from "lucide-react";
import { useRef, useState } from "react";

import { duration, VoiceTimingChart } from "./voice-timing-chart";

import {
  PERF_DURATIONS as span,
  PERF_PHASE_LABELS,
  PERF_PHASES as mark,
} from "@/lib/perf/journeys";
import { cn } from "@/lib/utils";

const AUDIO_STEPS = [
  span.speakSetup,
  span.speakWorklet,
  span.speakAttach,
  span.speakLearn,
  mark.speakCaptured,
  mark.speakRejected,
  span.speakHandoff,
  span.speakResponse,
  span.speakPlayback,
  mark.speakFailed,
  mark.speakInterrupted,
  span.speakRestore,
] as const;

const DESCRIPTIONS: Record<(typeof AUDIO_STEPS)[number], string> = {
  [span.speakSetup]:
    "From choosing background listening until the local detector is ready to learn.",
  [span.speakWorklet]: "AudioWorklet.addModule() loads and registers the local detector.",
  [span.speakAttach]: "RTCRtpSender.replaceTrack() connects the filtered track to the open call.",
  [span.speakLearn]: "Length of the example phrase that taught this device what to listen for.",
  [mark.speakCaptured]: "Audio from the first detected sound until the local phrase matcher opens.",
  [mark.speakRejected]:
    "Length of unmatched activity, including attempts to teach an unclear phrase.",
  [span.speakHandoff]:
    "Time from a local match until the server detects speech on the filtered track.",
  [span.speakResponse]: "Server speech end to the start of the first model response.",
  [span.speakPlayback]:
    "Server speech end to the first audio playback event, including time spent on tools.",
  [mark.speakFailed]: "A local match went five seconds without a server speech event.",
  [mark.speakInterrupted]:
    "Time in background mode before a capture failure, capped at two minutes.",
  [span.speakRestore]: "RTCRtpSender.replaceTrack() reconnects the original microphone.",
};

const count = new Intl.NumberFormat("en");

function SummaryStat({
  label,
  value,
  icon: Icon,
  detail,
}: {
  label: string;
  value: string;
  icon: LucideIcon;
  detail: string;
}) {
  return (
    <div className="grid min-w-0 gap-stack-sm bg-card p-inset-md sm:p-inset-lg">
      <dt className="flex items-center gap-inline-sm text-xs text-muted-foreground">
        <Icon aria-hidden className="size-4 shrink-0" />
        {label}
      </dt>
      <dd className="grid gap-stack-xs">
        <span className="font-commissioner text-2xl font-medium tracking-tight tabular-nums sm:text-3xl">
          {value}
        </span>
        <span className="text-2xs text-muted-foreground">{detail}</span>
      </dd>
    </div>
  );
}

function Operations({
  label,
  rows,
  active,
  choose,
  tools = false,
}: {
  label: string;
  rows: VoiceTimingSeries[];
  active: SpeakBackgroundMetric;
  choose: (phase: SpeakBackgroundMetric) => void;
  tools?: boolean;
}) {
  const peak = Math.max(1, ...rows.map((row) => row.p95 ?? row.p50 ?? 0));

  return (
    <section aria-label={label} className="grid min-w-0 gap-stack-sm">
      <div className="flex items-baseline gap-inline-sm px-inset-sm text-2xs text-muted-foreground sm:gap-inline-lg sm:px-inset-lg">
        <h3 className="min-w-0 flex-1 text-sm font-medium text-foreground">{label}</h3>
        <span className="w-12 text-right sm:w-20">Events</span>
        <span className="hidden w-1/4 sm:block">Latency</span>
        <span className="w-14 text-right sm:w-20">Median</span>
        <span className="w-14 text-right sm:w-20">p95</span>
      </div>
      {rows.length === 0 ? (
        <p className="px-inset-sm py-inset-md text-xs text-muted-foreground sm:px-inset-lg">
          No {tools ? "tool calls" : "audio events"} in this period.
        </p>
      ) : (
        rows.map((row) => (
          <button
            key={row.phase}
            aria-pressed={active === row.phase}
            className="organic-focus flex min-h-11 w-full items-center gap-inline-sm rounded-lg border border-transparent px-inset-sm py-inset-sm text-left text-xs tabular-nums text-muted-foreground hover:text-foreground aria-pressed:border-border aria-pressed:bg-muted/60 aria-pressed:text-foreground sm:gap-inline-lg sm:px-inset-lg"
            type="button"
            onClick={() => choose(row.phase)}
          >
            <span
              className={cn(
                "min-w-0 flex-1 break-words text-foreground",
                tools && "break-all font-mono"
              )}
            >
              {PERF_PHASE_LABELS[row.phase]}
            </span>
            <span className="w-12 text-right sm:w-20">{count.format(row.samples)}</span>
            <span
              aria-hidden
              className="relative hidden h-1.5 w-1/4 rounded-full bg-muted sm:block"
            >
              {row.p95 !== null ? (
                <span
                  className="absolute inset-y-0 left-0 rounded-full bg-chart-1/50"
                  style={{ width: `${(100 * row.p95) / peak}%` }}
                />
              ) : null}
              <span
                className="absolute inset-y-0 left-0 rounded-full bg-chart-2"
                style={{ width: `${(100 * (row.p50 ?? 0)) / peak}%` }}
              />
            </span>
            <span className="w-14 text-right text-foreground sm:w-20">{duration(row.p50)}</span>
            <span className="w-14 text-right sm:w-20">{duration(row.p95)}</span>
          </button>
        ))
      )}
    </section>
  );
}

const RANGE_LABELS = { "24h": "24 hours", "7d": "7 days", "30d": "30 days" } as const;

export function VoiceHeading({
  range,
  phase,
}: {
  range: PerfRange;
  phase?: SpeakBackgroundMetric;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-inline-md">
      <div className="grid gap-stack-xs">
        <h1 className="font-commissioner text-2xl font-medium tracking-tight">Voice performance</h1>
        <p className="text-sm text-muted-foreground">
          Background listening from wake phrase to spoken reply.
        </p>
      </div>
      <nav
        aria-label="Time range"
        className="inline-flex items-center gap-inline-xs rounded-full border border-border bg-card/60 p-1"
      >
        {Object.entries(RANGE_LABELS).map(([key, label]) => (
          <Link
            key={key}
            aria-current={key === range ? "page" : undefined}
            className="organic-focus inline-flex min-h-11 items-center rounded-full px-inset-md text-xs text-muted-foreground hover:text-foreground aria-[current=page]:bg-foreground aria-[current=page]:text-background"
            href={`/admin/voice-performance?range=${key}${phase ? `&phase=${encodeURIComponent(phase)}` : ""}`}
          >
            {label}
          </Link>
        ))}
      </nav>
    </header>
  );
}

export function VoiceDashboard({
  series,
  range,
  initialPhase,
}: {
  series: VoiceTimingSeries[];
  range: PerfRange;
  initialPhase: SpeakBackgroundMetric;
}) {
  const [phase, setPhase] = useState(initialPhase);
  const chart = useRef<HTMLDivElement>(null);
  const byPhase = new Map(series.map((row) => [row.phase, row]));
  const active = byPhase.get(phase) ?? series[0];
  const playback = byPhase.get(span.speakPlayback);
  const events = (key: SpeakBackgroundMetric) => count.format(byPhase.get(key)?.samples ?? 0);
  const audio = AUDIO_STEPS.flatMap((key) => byPhase.get(key) ?? []);
  const tools = series
    .filter((row) => row.phase.startsWith("speak:tool"))
    .sort((a, b) => b.samples - a.samples);
  const description = Object.hasOwn(DESCRIPTIONS, active.phase)
    ? DESCRIPTIONS[active.phase as keyof typeof DESCRIPTIONS]
    : "Round trip from dispatching this tool through reading its result, including failed requests.";

  const choose = (next: SpeakBackgroundMetric) => {
    setPhase(next);
    chart.current?.scrollIntoView?.({ block: "nearest" });
  };

  return (
    <>
      <VoiceHeading phase={active.phase} range={range} />
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border bg-border md:grid-cols-4">
        <SummaryStat
          detail={`${events(mark.speakRejected)} rejected candidates`}
          icon={AudioLines}
          label="Wake matches"
          value={events(mark.speakCaptured)}
        />
        <SummaryStat
          detail={`p95 ${duration(playback?.p95 ?? null)} · ${events(span.speakPlayback)} events`}
          icon={Clock3}
          label="Median to playback"
          value={duration(playback?.p50 ?? null)}
        />
        <SummaryStat
          detail={`${count.format(tools.length)} ${tools.length === 1 ? "operation" : "operations"}`}
          icon={Wrench}
          label="Tool calls"
          value={count.format(tools.reduce((total, row) => total + row.samples, 0))}
        />
        <SummaryStat
          detail={`${events(mark.speakInterrupted)} interruptions`}
          icon={TimerOff}
          label="Handoff timeouts"
          value={events(mark.speakFailed)}
        />
      </dl>

      <div ref={chart} className="min-w-0 scroll-mt-stack-md">
        <VoiceTimingChart
          key={active.phase}
          description={description}
          hourly={range === "24h"}
          series={active}
        />
      </div>

      <div className="grid min-w-0 gap-stack-2xl rounded-2xl border border-border bg-card/80 p-inset-sm sm:p-inset-lg">
        <header className="grid gap-stack-xs px-inset-sm pt-inset-sm sm:px-inset-lg">
          <h2 className="text-lg font-medium tracking-tight">Operations</h2>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Select a row to inspect its timeline. Bars compare median and p95 within each group.
          </p>
        </header>
        <Operations active={active.phase} choose={choose} label="Audio path" rows={audio} />
        <Operations tools active={active.phase} choose={choose} label="Tools" rows={tools} />
      </div>
    </>
  );
}
