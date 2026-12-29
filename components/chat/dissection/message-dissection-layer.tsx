"use client";

import "./dissection.css";

import type { UIMessage } from "ai";
import type { RefObject } from "react";

import { regular_spring_config, snapshot, type Vector4 } from "@organic-llm/morph-physics";
import { useMorphPhysics } from "@organic-llm/morph-physics/react";
import { useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";

import { MessageDissectionCard } from "./message-dissection-card";

import { useDissectionTitle } from "@/hooks/use-dissection-title";
import { buildMessageDissection } from "@/lib/dissection/model";
import { DISSECTION_CLOSE_MS } from "@/lib/dissection/motion";
import { focusLastBefore } from "@/lib/dom/focus-last-before";
import { triggerInsetY } from "@/lib/layout/nav-chrome";
import { cn } from "@/lib/utils";

export type DissectionPhase = "open" | "closing";

type MessageDissectionLayerProps = {
  /** The positioned box the conversation fills; the card morphs within it. */
  stageRef: RefObject<HTMLDivElement | null>;
  /** Arcadia's dock overlays only the extended transcript, outside the stage. */
  overlayComposer: boolean;
  messageId: string;
  phase: DissectionPhase;
  messages: readonly UIMessage[];
  threadId: string | undefined;
  onRequestClose: () => void;
  /** The close morph finished; unmount. */
  onClosed: () => void;
};

function originElement(stage: HTMLElement, messageId: string): HTMLElement | null {
  return stage.querySelector<HTMLElement>(`[data-dissect-origin="${CSS.escape(messageId)}"]`);
}

/**
 * The dissection card's layer, above the conversation. The card starts as the reply's own box
 * and springs out to fill the thread's column (the same spring as the chat ↔ rabbit hole morph);
 * closing springs it back onto the reply. Geometry comes from measured boxes, never literals.
 */
export function MessageDissectionLayer({
  stageRef,
  overlayComposer,
  messageId,
  phase,
  messages,
  threadId,
  onRequestClose,
  onClosed,
}: MessageDissectionLayerProps) {
  const reduceMotion = useReducedMotion();
  const targetRef = useRef<HTMLDivElement | null>(null);
  const openedFor = useRef<string | null>(null);
  const { elementRef, reset, morphTo } = useMorphPhysics({ config: regular_spring_config });
  const message = messages.find((m) => m.id === messageId) ?? null;
  const dissection = useMemo(
    () => (message ? buildMessageDissection({ message, threadMessages: messages }) : null),
    [message, messages]
  );
  const title = useDissectionTitle(threadId, message ?? { id: messageId, parts: [] });

  const measure = useCallback((): { from: Vector4; to: Vector4 } | null => {
    const stage = stageRef.current;
    const target = targetRef.current;

    if (!stage || !target) return null;
    const to = snapshot(target, stage);
    const origin = originElement(stage, messageId);

    return { from: origin ? snapshot(origin, stage) : to, to };
  }, [stageRef, messageId]);

  // Open, before paint: place the card on the reply's own box (reduced motion: on the column).
  useLayoutEffect(() => {
    if (phase !== "open" || openedFor.current === messageId) return;
    const boxes = measure();

    if (!boxes) return;
    openedFor.current = messageId;
    reset(reduceMotion ? boxes.to : boxes.from);
  }, [phase, messageId, measure, reset, reduceMotion]);

  // Then spring out to the column. Runs after the morph hook has started its frame loop.
  useEffect(() => {
    if (phase !== "open" || reduceMotion) return;
    const boxes = measure();

    if (boxes) morphTo(boxes.to);
  }, [phase, messageId, measure, morphTo, reduceMotion]);

  // Close: spring back onto the reply (re-measured: the thread may have resized), then hand over.
  useEffect(() => {
    if (phase !== "closing") return;
    const boxes = measure();

    if (reduceMotion || !boxes) {
      onClosed();

      return;
    }
    morphTo(boxes.from);
    const id = window.setTimeout(onClosed, DISSECTION_CLOSE_MS);

    return () => window.clearTimeout(id);
  }, [phase, measure, morphTo, onClosed, reduceMotion]);

  // Follow the column while open (window resize, sidebar toggle, composer height).
  useEffect(() => {
    const stage = stageRef.current;

    if (!stage || phase !== "open") return;
    const observer = new ResizeObserver(() => {
      const boxes = measure();

      if (!boxes) return;
      if (reduceMotion) reset(boxes.to);
      else morphTo(boxes.to);
    });

    observer.observe(stage);
    const target = targetRef.current;

    if (target) observer.observe(target);

    return () => observer.disconnect();
  }, [stageRef, phase, measure, morphTo, reduceMotion, reset]);

  // The hidden thread is out of the tab order in effect: focus landing in it moves past it, onto
  // the card going forward and onto the control before the thread going back.
  useEffect(() => {
    const thread = stageRef.current?.querySelector<HTMLElement>("[data-dissection-thread]");

    if (!thread || phase !== "open") return;
    const onFocusIn = (event: FocusEvent) => {
      const from = event.relatedTarget;
      const goingBack =
        from instanceof Node &&
        Boolean(thread.compareDocumentPosition(from) & Node.DOCUMENT_POSITION_FOLLOWING);

      if (goingBack && focusLastBefore(thread)) return;
      elementRef.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    };

    thread.addEventListener("focusin", onFocusIn);

    return () => thread.removeEventListener("focusin", onFocusIn);
  }, [stageRef, phase, elementRef]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector("[data-radix-popper-content-wrapper]")) return;
      onRequestClose();
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onRequestClose]);

  return (
    <div className="pointer-events-none absolute inset-0 z-20" data-dissection-layer={phase}>
      {/*
       * Measure the stage, never the transcript's extension behind Arcadia's dock. In
       * ordinary chat the dock overlaps the stage by -mt-10. Keep the full nav band
       * on desktop too, where the card can span both corners of a narrow window.
       */}
      <div
        aria-hidden
        className={cn(
          "invisible absolute inset-0 mx-auto w-full max-w-232 px-4 sm:px-7",
          triggerInsetY,
          "md:pt-16",
          overlayComposer ? "pb-inset-sm" : "pb-12"
        )}
      >
        <div ref={targetRef} className="h-full w-full" />
      </div>
      <div
        ref={elementRef}
        className="pointer-events-auto absolute left-0 top-0 overflow-hidden rounded-2xl will-change-transform"
      >
        {dissection ? (
          <MessageDissectionCard dissection={dissection} title={title} onClose={onRequestClose} />
        ) : null}
      </div>
    </div>
  );
}
