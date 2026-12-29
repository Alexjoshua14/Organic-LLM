"use client";

import type { RefObject } from "react";

import { useEffect } from "react";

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
          ? watchChat(active, view, dock, threadId, checkingStream, emptyPicker)
          : undefined;
    };

    observe();
    const unsubscribe = subscribePerfTraces(observe);

    return () => {
      unsubscribe();
      stop?.();
    };
  }, [threadId, stage, composer, checkingStream, hidden, emptyPicker]);
}

function watchChat(
  trace: PerfTrace,
  view: HTMLElement,
  dock: HTMLElement,
  threadId: string,
  checkingStream: boolean,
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
  if (!checkingStream) once(PERF_PHASES.chatUnlocked);

  let frame = 0;
  let disposed = false;
  let observer: MutationObserver | undefined;
  const stop = () => {
    disposed = true;
    cancelAnimationFrame(frame);
    clearTimeout(deadline);
    observer?.disconnect();
    view.removeEventListener("scroll", schedule, true);
  };
  const deadline = setTimeout(stop, MAX_OBSERVATION_MS);
  const current = () =>
    isPerfCollecting() && getPerfSnapshot().active === trace && window.location.pathname === here;

  function schedule() {
    if (disposed || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!current()) {
        stop();

        return;
      }
      const scroller = view.querySelector<HTMLElement>(".conversation-scroll");
      const editor = dock.querySelector<HTMLElement>(
        '.editor-surface[contenteditable="true"], textarea:not([disabled])'
      );
      const visible =
        scroller &&
        scroller.clientHeight > 0 &&
        (!emptyPicker || scroller.querySelector('[role="radiogroup"][aria-label="Chat style"]')) &&
        Math.abs(scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop) <
          BOTTOM_TOLERANCE;
      const editable = editor && editor.getClientRects().length > 0;

      // Wait through a paint, just as the browser benchmark does. After the first
      // view, a reader scrolling up while the stream check runs is still ready.
      if (
        (visible && !seen(PERF_PHASES.chatVisible)) ||
        (editable && !seen(PERF_PHASES.chatEditor)) ||
        (!checkingStream && editable && seen(PERF_PHASES.chatVisible))
      ) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          if (!current()) {
            stop();

            return;
          }
          if (visible) once(PERF_PHASES.chatVisible);
          if (editable) once(PERF_PHASES.chatEditor);
          if (!checkingStream && editable && scroller && seen(PERF_PHASES.chatVisible)) {
            stop();
            rememberChatJourney(scroller, trace);
            completeForJourney([...CHAT_JOURNEYS], PERF_PHASES.chatUsable);
          } else {
            schedule();
          }
        });
      }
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
