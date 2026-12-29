"use client";

import type { RefObject } from "react";

import { useEffect, useRef } from "react";

import { isPerfCollecting } from "@/lib/perf/enabled";
import { PERF_PHASES } from "@/lib/perf/journeys";
import { rememberChatJourney } from "@/lib/perf/history";
import {
  completeForJourney,
  getPerfSnapshot,
  isPerfDestination,
  mark,
  subscribePerfTraces,
  type PerfTrace,
} from "@/lib/perf/trace-store";

const CHAT_JOURNEYS = ["load", "to-chat", "to-arcadia", "thread-switch"] as const;
const BOTTOM_TOLERANCE = 4;
const MAX_OBSERVATION_MS = 30_000;

type StreamGate = { checking: boolean; onChange?: () => void };

type ChatReadyOptions = {
  threadId: string;
  stage: RefObject<HTMLElement | null>;
  composer: RefObject<HTMLElement | null>;
  checkingStream: boolean;
  hidden: boolean;
  emptyPicker: boolean;
};

/** Watch only the destination's own DOM. No document-wide observer or polling while a fetch runs. */
export function usePerfChatReady({
  threadId,
  stage,
  composer,
  checkingStream,
  hidden,
  emptyPicker,
}: ChatReadyOptions) {
  // Unlock and paint race one another. Preserve the in-flight paint when the
  // request settles and finish immediately if both visual checks already passed.
  const stream = useRef<StreamGate>({ checking: checkingStream });

  useEffect(() => {
    stream.current.checking = checkingStream;
    stream.current.onChange?.();
  }, [checkingStream]);

  useEffect(() => {
    const view = stage.current;
    const dock = composer.current;

    if (hidden || !view || !dock || !threadId) return;
    // Auth may settle after the conversation mounts. Listen for new journeys
    // without rerendering the whole chat for each mark.
    let previous: PerfTrace | null = null;
    let stop: (() => void) | undefined;
    const observe = () => {
      const active = getPerfSnapshot().active;

      if (previous === active) return;
      previous = active;
      stop?.();
      stop =
        active && isPerfCollecting()
          ? watchChat(active, view, dock, threadId, stream.current, emptyPicker)
          : undefined;
    };

    observe();
    const unsubscribe = subscribePerfTraces(observe);

    return () => {
      unsubscribe();
      stop?.();
    };
  }, [threadId, stage, composer, hidden, emptyPicker]);
}

function watchChat(
  trace: PerfTrace,
  view: HTMLElement,
  dock: HTMLElement,
  threadId: string,
  stream: StreamGate,
  emptyPicker: boolean
) {
  if (!CHAT_JOURNEYS.some((id) => id === trace.journey)) return;
  const here = window.location.pathname;

  if (!isPerfDestination(trace, here) || here.split("/").filter(Boolean).at(-1) !== threadId)
    return;

  const seen = (phase: string) => trace.marks.some((m) => m.name === phase);
  const once = (phase: string) => {
    if (!seen(phase)) mark(phase);
  };

  once(PERF_PHASES.chatMounted);
  if (!stream.checking) once(PERF_PHASES.chatUnlocked);

  let frame = 0;
  let disposed = false;
  let observer: MutationObserver | undefined;
  const stop = () => {
    disposed = true;
    stream.onChange = undefined;
    cancelAnimationFrame(frame);
    clearTimeout(deadline);
    observer?.disconnect();
    view.removeEventListener("scroll", schedule, true);
  };
  const deadline = setTimeout(stop, MAX_OBSERVATION_MS);
  const current = () =>
    isPerfCollecting() && getPerfSnapshot().active === trace && window.location.pathname === here;

  const scroller = () => view.querySelector<HTMLElement>(".conversation-scroll");
  const editor = () =>
    dock.querySelector<HTMLElement>(
      '.editor-surface[contenteditable="true"], textarea:not([disabled])'
    );
  const finish = () => {
    if (stream.checking || !seen(PERF_PHASES.chatVisible) || !seen(PERF_PHASES.chatEditor)) return;
    const surface = scroller();

    if (!surface || !editor()?.getClientRects().length) return;
    stop();
    rememberChatJourney(surface, trace);
    completeForJourney([...CHAT_JOURNEYS], PERF_PHASES.chatUsable);
  };

  stream.onChange = () => {
    if (!current()) return stop();
    if (stream.checking) return;
    once(PERF_PHASES.chatUnlocked);
    finish();
    schedule();
  };

  function schedule() {
    if (disposed || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!current()) return stop();
      const surface = scroller();
      const visible =
        surface &&
        surface.clientHeight > 0 &&
        (!emptyPicker || surface.querySelector('[role="radiogroup"][aria-label="Chat style"]')) &&
        Math.abs(surface.scrollHeight - surface.clientHeight - surface.scrollTop) <
          BOTTOM_TOLERANCE;
      const editable = Boolean(editor()?.getClientRects().length);

      if (
        (!visible || seen(PERF_PHASES.chatVisible)) &&
        (!editable || seen(PERF_PHASES.chatEditor))
      ) {
        finish();

        return;
      }

      // Wait through a paint, just as the browser benchmark does. A reader
      // scrolling up after that paint while waiting for unlock is still ready.
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!current()) return stop();
        if (visible) once(PERF_PHASES.chatVisible);
        if (editable) once(PERF_PHASES.chatEditor);
        finish();
        schedule();
      });
    });
  }

  if (typeof MutationObserver !== "undefined") {
    observer = new MutationObserver(schedule);
    observer.observe(view, { childList: true, subtree: true });
    observer.observe(dock, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["contenteditable", "disabled"],
    });
  }
  view.addEventListener("scroll", schedule, true);
  schedule();

  return stop;
}
