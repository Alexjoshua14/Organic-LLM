"use client";

import { Activity, Square, Trash2 } from "lucide-react";
import { useSyncExternalStore } from "react";

import { duration } from "./voice-timing-chart";

import { PERF_PHASE_LABELS } from "@/lib/perf/journeys";
import {
  clearVoiceTrace,
  getEmptyVoiceTrace,
  getVoiceTrace,
  isVoiceTraceAllowed,
  noVoiceTrace,
  MAX_VOICE_SPANS,
  startVoiceTrace,
  stopVoiceTrace,
  subscribeVoiceTrace,
} from "@/lib/perf/voice-trace";
import { cn } from "@/lib/utils";

export function VoiceWaterfall() {
  const { recording, spans } = useSyncExternalStore(
    subscribeVoiceTrace,
    getVoiceTrace,
    getEmptyVoiceTrace
  );
  const allowed = useSyncExternalStore(subscribeVoiceTrace, isVoiceTraceAllowed, noVoiceTrace);
  const ordered = spans.slice().sort((a, b) => a.start - b.start || b.end - a.end);
  const start = ordered[0]?.start ?? 0;
  const elapsed = Math.max(1, (spans.at(-1)?.end ?? 0) - start);
  const Icon = recording ? Square : Activity;

  return (
    <section
      aria-label="This tab"
      className="grid min-w-0 gap-stack-lg rounded-2xl border border-border bg-card/80 p-inset-lg sm:p-inset-xl"
    >
      <header className="flex flex-wrap items-start justify-between gap-inline-md">
        <div className="grid gap-stack-xs">
          <h2 className="text-lg font-medium tracking-tight">This tab</h2>
          <p className="max-w-xl text-xs leading-relaxed text-muted-foreground">
            {allowed ? (
              <>
                Start a capture, then try background listening in this tab. The last{" "}
                {MAX_VOICE_SPANS} timings stay here until you clear them, turn off sharing, reload
                or sign out. Capture stops after two minutes.
              </>
            ) : (
              "Capture requires a signed-in session with performance sharing enabled in Settings."
            )}
          </p>
        </div>
        <div className="flex items-center gap-inline-sm">
          <button
            className="organic-focus inline-flex min-h-11 items-center gap-inline-sm rounded-full border border-border px-inset-lg text-xs hover:text-lumen"
            type="button"
            disabled={!allowed}
            onClick={recording ? stopVoiceTrace : startVoiceTrace}
          >
            <Icon aria-hidden className="size-4" />
            {recording ? "Stop capture" : spans.length ? "New capture" : "Capture timings"}
          </button>
          {spans.length > 0 && !recording ? (
            <button
              aria-label="Clear local timings"
              className="organic-focus inline-flex size-11 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
              type="button"
              onClick={clearVoiceTrace}
            >
              <Trash2 aria-hidden className="size-4" />
            </button>
          ) : null}
        </div>
      </header>
      {recording && spans.length === 0 ? (
        <p className="text-xs text-muted-foreground" role="status">
          Waiting for a voice operation…
        </p>
      ) : null}
      {spans.length > 0 ? (
        <div className="grid min-w-0 gap-stack-md">
          <div className="flex justify-between gap-inline-sm text-xs text-muted-foreground">
            <span>
              {recording ? "Capturing" : "Stopped"} · {spans.length} events
            </span>
            <span className="tabular-nums">
              {duration(start)} – {duration(start + elapsed)}
            </span>
          </div>
          <ol
            aria-label="Local timing waterfall"
            className="grid max-h-96 gap-stack-sm overflow-y-auto border-t border-border pt-stack-md text-xs tabular-nums"
          >
            {ordered.map((span, index) => (
              <li
                key={`${span.phase}-${span.end}-${index}`}
                className="flex items-center gap-inline-sm sm:gap-inline-lg"
              >
                <span className="w-1/3 break-words sm:w-60">
                  <span
                    className={cn(span.phase.startsWith("speak:tool") && "break-all font-mono")}
                  >
                    {PERF_PHASE_LABELS[span.phase]}
                  </span>
                  <span className="block text-2xs text-muted-foreground">
                    +{duration(span.start)}
                  </span>
                </span>
                <span aria-hidden className="relative h-3 min-w-0 flex-1 rounded-sm bg-muted">
                  <span
                    className={cn(
                      "absolute inset-y-0 min-w-px rounded-sm",
                      span.phase.startsWith("speak:tool") ? "bg-chart-1" : "bg-chart-2"
                    )}
                    style={{
                      left: `${(100 * (span.start - start)) / elapsed}%`,
                      width: `${(100 * (span.end - span.start)) / elapsed}%`,
                    }}
                  />
                </span>
                <span className="w-16 text-right">{duration(span.ms)}</span>
              </li>
            ))}
          </ol>
          <p className="text-2xs text-muted-foreground">
            Offsets are relative to capture start. Audio intervals use the sample length and the
            time the browser received the event.
          </p>
        </div>
      ) : null}
    </section>
  );
}
