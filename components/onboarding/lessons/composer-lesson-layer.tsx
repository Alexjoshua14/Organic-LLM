"use client";

import "./composer-lessons.css";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";

import { LessonKeycap, LessonLine } from "./lesson-line";

import { glassPreview } from "@/components/design-system/primitives";
import { useOnboarding } from "@/components/onboarding/onboarding-context";
import { VOICE_BAR_HEIGHT_PX, VOICE_BAR_TUCK_PX } from "@/components/voice/voice-live-bar-timing";
import { useVoiceSessionOptional } from "@/components/voice/voice-session-provider";
import { useSubmitOnEnter } from "@/hooks/use-mobile";
import { useIsApplePlatform, useOnboardingSnapshot } from "@/hooks/use-onboarding";
import {
  chordFromEvent,
  isImeComposing,
  plainEnterSends,
  stepMatches,
  type SubmitBinding,
} from "@/lib/core-input/submit-binding";
import { startsWithBtw, type ComposerSignals } from "@/lib/onboarding/composer-signals";
import {
  LESSON_MOTION,
  lessonMotionStyle,
  type LessonMotion,
} from "@/lib/onboarding/lesson-motion";
import {
  lessonContextBlock,
  lessonPushAllowed,
  lessonSessionKey,
  type LessonContext,
  type LessonUnavailableReason,
} from "@/lib/onboarding/lesson-pacing";
import {
  LESSON_PULL_WAIT_MS,
  registerLessonHost,
  type LessonPullSource,
} from "@/lib/onboarding/lesson-runtime";
import {
  BTW_FACT,
  LESSON_RUN_DONE,
  SEARCH_MEMORY_OPTIONS_STEP,
  STATIC_LESSON_INSTRUCTIONS,
  THREAD_REFERENCE_FACT,
  lessonPartsText,
  pressedKeycaps,
  sendKeyFact,
  sendKeyInstruction,
  toggleFact,
  type ComposerLessonId,
  type ComposerLessonSurface,
  type LessonPart,
} from "@/lib/onboarding/lessons";
import { isOnboardingHeld, holdOnboarding } from "@/lib/onboarding/onboarding-blockers";
import { onboardingActions } from "@/lib/onboarding/onboarding-actions";
import { getOnboardingSnapshot } from "@/lib/onboarding/onboarding-store";
import { BLOCKING_SELECTORS, isAnchorPresentable } from "@/lib/onboarding/presentability";
import { tipLogBlock } from "@/lib/onboarding/tip-pacing";
import { TIP_TIMING, type TipTiming } from "@/lib/onboarding/tip-timing";
import { cn } from "@/lib/utils";

/** Holds feature tips (and other first-visit notices) off while a lesson is on screen. */
export const LESSON_HOLD_ID = "composer-lesson";

/** Any of these counts as the person being busy; a reply-time lesson waits for a pause. */
const ACTIVITY_EVENTS = [
  "pointerdown",
  "keydown",
  "wheel",
  "touchstart",
  "input",
  "scroll",
] as const;

/** Lessons that are done by typing: asking for one puts the caret in the composer. */
const TYPING_LESSONS: ReadonlySet<ComposerLessonId> = new Set(["send-key", "btw"]);

/** A line where Enter starts or continues a block (code fence, list, heading, quote). */
const BLOCK_LINE = /^(```|~~~|[-*+] |\d+[.)] |#{1,6} |> )/;

/** Blocks where Enter belongs to the editor (a new item, a line of code), not to sending. */
const ENTER_OWNING_BLOCKS = "pre, li, blockquote, h1, h2, h3, h4, h5, h6";

type LessonSource = "push" | LessonPullSource;

/** Where a guided run is: which lesson of how many. */
type RunPosition = { index: number; total: number };

type ActiveLesson = {
  id: ComposerLessonId;
  source: LessonSource;
  /** search-memory on a compact layout: 0 points at Options, 1 at the chips inside it. */
  step: 0 | 1;
  /** `finished`: a guided run's closing line, after its last lesson. */
  phase: "teach" | "done" | "finished";
  fact: string | null;
  userId: string;
  slot: HTMLElement | null;
  /** Set when the lesson is part of a guided run; drives the progress dots. */
  run: RunPosition | null;
};

type PendingPush = { id: ComposerLessonId; kind: "slip" | "after-reply"; armedAt: number };
type PendingPull = { id: ComposerLessonId; source: LessonPullSource; at: number };

/**
 * A guided run's progress: one dot per lesson, the current one lit with Lumen, finished ones
 * solid, the rest faint. Never words: the dots are the only state shown.
 */
function LessonRunDots({ run, phase }: { run: RunPosition; phase: ActiveLesson["phase"] }) {
  return (
    <span aria-hidden className="composer-lesson-dots">
      {Array.from({ length: run.total }, (_, index) => {
        const done =
          phase === "finished" || index < run.index || (index === run.index && phase === "done");

        return (
          <span
            key={index}
            className="composer-lesson-dot"
            data-state={done ? "done" : index === run.index ? "current" : "next"}
          />
        );
      })}
    </span>
  );
}

/** A menu opened from a control inside the composer (the + menu, and its submenus). */
function openedFromComposer(root: HTMLElement, layer: Element, depth = 0): boolean {
  const triggerId = layer.getAttribute("aria-labelledby");
  const trigger = triggerId ? root.ownerDocument.getElementById(triggerId) : null;

  if (!trigger || depth > 3) return false;
  if (root.contains(trigger)) return true;
  const parent = trigger.closest('[role="menu"]');

  return parent != null && openedFromComposer(root, parent, depth + 1);
}

/** One of the composer's own menus is open (it portals to the page, but it is the composer's). */
export function composerMenuOpen(root: HTMLElement): boolean {
  return root.querySelector('[aria-haspopup="menu"][aria-expanded="true"]') != null;
}

/**
 * True while something outside this composer is open (a dialog, menu, sheet, a feature tip) or
 * another notice holds onboarding. This composer's own panels (Options, the slash menu, the +
 * menu) and the lesson's own hold do not count: they cover the tab, they don't end it.
 */
export function lessonBlockedOutside(root: HTMLElement, holdId: string): boolean {
  if (isOnboardingHeld(holdId)) return true;
  const doc = root.ownerDocument;

  // A modal menu locks scrolling too; the composer's own doesn't count.
  if (doc.body?.hasAttribute("data-scroll-locked") && !composerMenuOpen(root)) return true;
  if (doc.querySelector('[data-feature-tip][data-state="open"]')) return true;

  for (const element of doc.querySelectorAll(BLOCKING_SELECTORS)) {
    if (!root.contains(element) && !openedFromComposer(root, element)) return true;
  }

  return false;
}

type LessonTarget = Pick<ActiveLesson, "id" | "step" | "phase">;

/**
 * The real controls a lesson is about. CoreInput marks them with `data-lesson-target`; a
 * control inside a Lumen chip host lights through its rim, any other control takes the cue
 * itself. `/btw` is typed, so it has no control to point at.
 */
function cueTargets(root: HTMLElement, lesson: LessonTarget): HTMLElement[] {
  if (lesson.phase !== "teach") return [];
  let controls: Array<HTMLElement | null> = [];

  if (lesson.id === "search-memory") {
    controls =
      lesson.step === 0
        ? [root.querySelector<HTMLElement>('button[aria-label="Composer options"]')]
        : [...root.querySelectorAll<HTMLElement>('[data-chip="search"], [data-chip="memory"]')];
  } else if (lesson.id === "send-key") {
    controls = [root.querySelector<HTMLElement>('[data-lesson-target="send"]')];
  } else if (lesson.id === "thread-reference") {
    controls = [root.querySelector<HTMLElement>('[data-lesson-target="add"]')];
  }

  return controls
    .map((control) => control?.closest<HTMLElement>(".composer-tool-chip-host") ?? control)
    .filter((target): target is HTMLElement => target != null);
}

/**
 * The Options panel, in either of its homes: the Popover's panel carries the class, the inline
 * panel (CoreInput Next) carries the attribute.
 */
const OPTIONS_PANEL = ".core-input-options-panel, [data-core-input-options-panel]";

/** The step a lesson opens on: search-memory on a compact layout starts at Options. */
function openingStep(root: HTMLElement, id: ComposerLessonId, condensed: boolean): 0 | 1 {
  const optionsOpen = root.querySelector(OPTIONS_PANEL) != null;

  return id === "search-memory" && condensed && !optionsOpen ? 0 : 1;
}

/** The controls a lesson points at are here (the search lesson needs its chips, or Options). */
function lessonDoable(root: HTMLElement, id: ComposerLessonId, condensed: boolean): boolean {
  if (id !== "search-memory") return true;

  return (
    cueTargets(root, { id, phase: "teach", step: openingStep(root, id, condensed) }).length > 0
  );
}

function draftText(root: HTMLElement): string {
  const field = root.querySelector<HTMLTextAreaElement>('textarea[name="message"]');

  if (field) return field.value;

  return root.querySelector<HTMLElement>('[contenteditable="true"]')?.innerText ?? "";
}

function focusComposer(root: HTMLElement) {
  const editor =
    root.querySelector<HTMLElement>('[contenteditable="true"]') ??
    root.querySelector<HTMLElement>('textarea[name="message"]');

  editor?.focus({ preventScroll: true });
}

export type ComposerLessonsConfig = {
  surface: ComposerLessonSurface;
  /** The thread has an assistant message. */
  hasReply: boolean;
  /**
   * A side thread (`/btw`, tuning) owns the composer: nothing new appears, but a lesson that
   * just finished (opening /btw finishes the btw lesson) still states its fact.
   */
  paused?: boolean;
};

export type ComposerLessonLayerProps = ComposerLessonsConfig & {
  signals: ComposerSignals;
  /** This composer's send key; none means plain Enter sends. */
  binding: SubmitBinding | undefined;
  /** The chat status: lessons wait while a reply is on its way. */
  status: string;
  draftEmpty: boolean;
  /** The compact layout, where the search and memory chips live inside Options. */
  condensed: boolean;
  /** Changes when the composer moves to another thread (or a side thread opens). */
  threadKey: string | null;
  /** Injectable for tests (JSDOM has no layout). */
  anchorProbe?: (element: HTMLElement) => boolean;
  /** `holdId` is this layer's own onboarding hold, which never blocks it. */
  blockedProbe?: (root: HTMLElement, holdId: string) => boolean;
  timing?: TipTiming;
  motion?: LessonMotion;
};

/**
 * Composer lessons for one CoreInput: a small tab on the composer's leading edge that teaches
 * one thing at a time and finishes when the person does it. Pushed lessons share the feature
 * tips' pacing and never appear while a reply streams; asked-for lessons (Guide, Aion) skip the
 * pacing but still wait for anything open to close. See `docs/design/composer-onboarding.md`.
 *
 * The tab is plain markup in the composer's panel slot, not a popover: it takes no focus, traps
 * none, and leaves Escape to the rest of the page unless focus is in this composer.
 */
export function ComposerLessonLayer({
  surface,
  hasReply,
  paused = false,
  signals,
  binding,
  status,
  draftEmpty,
  condensed,
  threadKey,
  anchorProbe = isAnchorPresentable,
  blockedProbe = lessonBlockedOutside,
  timing = TIP_TIMING,
  motion = LESSON_MOTION,
}: ComposerLessonLayerProps) {
  const onboarding = useOnboardingSnapshot();
  const { autoEligible } = useOnboarding();
  const apple = useIsApplePlatform();
  const keyboard = useSubmitOnEnter();
  const voiceLive = Boolean(useVoiceSessionOptional()?.connected);
  const holdId = `${LESSON_HOLD_ID}:${useId()}`;
  const busy = status === "submitted" || status === "streaming";
  const enterSends = binding ? plainEnterSends(binding) : true;
  const context = useMemo<LessonContext>(
    () => ({ surface, keyboard, enterSends, hasReply }),
    [surface, keyboard, enterSends, hasReply]
  );

  const latest = useRef({ context, busy, draftEmpty, autoEligible, condensed, voiceLive, paused });

  latest.current = { context, busy, draftEmpty, autoEligible, condensed, voiceLive, paused };

  const [root, setRoot] = useState<HTMLElement | null>(null);
  const rootRef = useRef<HTMLElement | null>(null);
  const hostRef = useCallback((element: HTMLElement | null) => {
    const next = element?.closest<HTMLElement>("[data-core-input-root]") ?? null;

    rootRef.current = next;
    setRoot(next);
  }, []);
  const tabRef = useRef<HTMLDivElement | null>(null);

  const [active, setActiveState] = useState<ActiveLesson | null>(null);
  /** What the tab shows; kept through the exit animation after `active` clears. */
  const [view, setView] = useState<ActiveLesson | null>(null);
  const activeRef = useRef<ActiveLesson | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [pressed, setPressed] = useState<ReadonlySet<string>>(() => new Set());
  const [pending, setPendingState] = useState<PendingPush | null>(null);
  const [pull, setPull] = useState<PendingPull | null>(null);
  const pendingBtwRef = useRef(false);
  /** A guided run in progress: the lessons in order and the one being taught. */
  const runRef = useRef<{ ids: readonly ComposerLessonId[]; index: number } | null>(null);
  const slipRef = useRef<{ timer: number } | null>(null);
  const visitRef = useRef({ threadKey, shown: false });
  const lastActivityRef = useRef(0);
  const announceFrameRef = useRef(0);

  const setActive = useCallback((next: ActiveLesson | null) => {
    activeRef.current = next;
    setActiveState(next);
    if (next) setView(next);
  }, []);

  const setPending = useCallback((next: PendingPush | null) => {
    setPendingState((current) => (current?.id === next?.id && next ? current : next));
  }, []);

  /** Says it in the live region. Cleared for a frame first, so the same words are said again. */
  const announce = useCallback((text: string) => {
    window.cancelAnimationFrame(announceFrameRef.current);
    setAnnouncement("");
    if (!text) return;
    announceFrameRef.current = window.requestAnimationFrame(() => setAnnouncement(text));
  }, []);

  useEffect(() => () => window.cancelAnimationFrame(announceFrameRef.current), []);

  const presentable = useCallback(
    (element: HTMLElement) => {
      const shell = element.querySelector<HTMLElement>("[data-prompt-input-shell]");

      return Boolean(shell && anchorProbe(shell));
    },
    [anchorProbe]
  );

  const partsFor = useCallback(
    (lesson: ActiveLesson): readonly LessonPart[] => {
      if (lesson.id === "send-key") {
        return binding ? sendKeyInstruction(binding, apple, lesson.source !== "push") : [];
      }
      if (lesson.id === "search-memory" && lesson.step === 0) return SEARCH_MEMORY_OPTIONS_STEP;

      return STATIC_LESSON_INSTRUCTIONS[lesson.id];
    },
    [apple, binding]
  );

  /**
   * Ends the lesson. Declining (Esc, Hide) is permanent and an implicit close counts toward it,
   * but only for pushed lessons: an asked-for lesson just closes. Focus on the tab goes back to
   * the composer, so nobody is left on a control that is gone.
   */
  const close = useCallback(
    (reason: "declined" | "implicit" | "silent", { keepRun = false } = {}) => {
      const current = activeRef.current;

      // Anything that ends a lesson ends its run, except the run moving to its next lesson.
      if (!keepRun) runRef.current = null;
      if (!current) return;
      if (current.source === "push" && current.phase === "teach") {
        if (reason === "declined")
          void onboardingActions.lessonDeclined(current.id, current.userId);
        if (reason === "implicit")
          onboardingActions.lessonClosedImplicitly(current.id, current.userId);
      }
      const element = rootRef.current;

      if (element && tabRef.current?.contains(element.ownerDocument.activeElement)) {
        focusComposer(element);
      }
      announce("");
      setPressed(new Set());
      setActive(null);
    },
    [announce, setActive]
  );

  const complete = useCallback(
    (current: ActiveLesson, fact: string) => {
      void onboardingActions.lessonCompleted(current.id, current.userId);
      setPressed(new Set());
      setActive({ ...current, phase: "done", fact });
      announce(fact);
    },
    [announce, setActive]
  );

  /** The search lesson's step follows Options: 1 while the panel is open (its chips), else 0. */
  const moveStep = useCallback(
    (step: 0 | 1) => {
      const current = activeRef.current;

      if (current?.id !== "search-memory" || current.phase !== "teach") return;
      if (current.step === step) return;
      const next = { ...current, step } as ActiveLesson;

      setActive(next);
      announce(lessonPartsText(partsFor(next)));
    },
    [announce, partsFor, setActive]
  );

  const show = useCallback(
    (id: ComposerLessonId, source: LessonSource, userId: string): boolean => {
      const element = rootRef.current;

      if (!element || !element.querySelector("[data-prompt-input-shell]")) return false;
      if (!lessonDoable(element, id, latest.current.condensed)) return false;
      const lesson: ActiveLesson = {
        id,
        source,
        step: openingStep(element, id, latest.current.condensed),
        phase: "teach",
        fact: null,
        userId,
        slot: element.querySelector<HTMLElement>("[data-core-input-panel-slot]"),
        run:
          source === "run" && runRef.current
            ? { index: runRef.current.index, total: runRef.current.ids.length }
            : null,
      };

      visitRef.current.shown = true;
      setActive(lesson);
      announce(
        `${lessonPartsText(partsFor(lesson))}${keyboard ? " Press Escape in the composer to dismiss it." : ""}`
      );

      return true;
    },
    [announce, keyboard, partsFor, setActive]
  );

  /**
   * Moves a guided run on. The next lesson waits, like any asked-for lesson, until the composer
   * is free (a reply landing). After the last one the run says its closing line, then leaves.
   */
  const advanceRun = useCallback((): boolean => {
    const run = runRef.current;

    if (!run) return false;
    const next = run.index + 1;

    if (next < run.ids.length) {
      runRef.current = { ...run, index: next };
      setPull({ id: run.ids[next]!, source: "run", at: Date.now() });

      return true;
    }
    runRef.current = null;
    const current = activeRef.current;

    if (current) {
      setActive({
        ...current,
        phase: "finished",
        fact: LESSON_RUN_DONE,
        run: { index: run.ids.length, total: run.ids.length },
      });
      announce(LESSON_RUN_DONE);
    }

    return true;
  }, [announce, setActive]);

  // A different thread, or the layout switching, ends the lesson and starts a new visit.
  useEffect(() => {
    if (visitRef.current.threadKey !== threadKey) {
      visitRef.current = { threadKey, shown: false };
      pendingBtwRef.current = false;
      setPending(null);
    }
    const current = activeRef.current;

    // A finishing lesson keeps its fact (opening /btw moves the composer to the side thread).
    if (current?.phase === "teach") close("implicit");
  }, [close, condensed, paused, setPending, threadKey]);

  // Signing out, switching accounts or turning tips off ends a pushed lesson quietly.
  useEffect(() => {
    const current = activeRef.current;

    if (!current) return;
    if (onboarding.userId !== current.userId) close("silent");
    else if (current.source === "push" && !onboarding.state.tipsEnabled) close("silent");
  }, [close, onboarding]);

  // Leaving the page mid-lesson is an implicit close.
  useEffect(
    () => () => {
      const current = activeRef.current;

      if (current?.source === "push" && current.phase === "teach") {
        onboardingActions.lessonClosedImplicitly(current.id, current.userId);
      }
    },
    []
  );

  // What the composer did: finish the lesson on screen, or count an unprompted use.
  useEffect(
    () =>
      signals.subscribe((signal) => {
        const userId = getOnboardingSnapshot().userId;

        if (!userId) return;
        const current = activeRef.current?.phase === "teach" ? activeRef.current : null;
        const ctx = latest.current.context;

        switch (signal.type) {
          case "sent": {
            if (slipRef.current) {
              window.clearTimeout(slipRef.current.timer);
              slipRef.current = null;
            }
            setPending(null);
            const viaKey = signal.via === "key";

            if (current?.id === "send-key" && viaKey && binding) {
              complete(current, sendKeyFact(binding, apple));

              return;
            }
            // A guided run stays with its lesson; anything else gives way to the send.
            if (current && current.source !== "run") close("implicit");
            if (viaKey && !lessonContextBlock("send-key", ctx)) {
              void onboardingActions.lessonUsed("send-key", userId);
            }
            pendingBtwRef.current = ctx.surface === "arcadia" && startsWithBtw(signal.text);

            return;
          }
          case "slash": {
            if (signal.name !== "btw") return;
            if (current?.id === "btw") complete(current, BTW_FACT);
            else void onboardingActions.lessonUsed("btw", userId);

            return;
          }
          case "toggle": {
            if (current?.id === "search-memory")
              complete(current, toggleFact(signal.field, signal.on));
            else void onboardingActions.lessonUsed("search-memory", userId);

            return;
          }
          case "thread-reference": {
            if (current?.id === "thread-reference") complete(current, THREAD_REFERENCE_FACT);
            else void onboardingActions.lessonUsed("thread-reference", userId);

            return;
          }
          case "options": {
            if (current?.id !== "search-memory" || !latest.current.condensed) return;
            moveStep(signal.open ? 1 : 0);

            return;
          }
        }
      }),
    [apple, binding, close, complete, moveStep, setPending, signals]
  );

  // The panel itself is the other witness to Options opening: it also moves the step when the
  // panel mounts or leaves without a signal (the inline panel, a panel already open).
  useEffect(() => {
    if (!root || active?.id !== "search-memory" || active.phase !== "teach") return;
    const follow = () => {
      if (latest.current.condensed) moveStep(root.querySelector(OPTIONS_PANEL) ? 1 : 0);
    };
    const observer = new MutationObserver(follow);

    observer.observe(root, { childList: true, subtree: true });

    return () => observer.disconnect();
  }, [active?.id, active?.phase, moveStep, root]);

  // A reply landed: the moment for a reply-time lesson (after a pause, with the draft empty).
  // Only within one thread: closing /btw mid-stream hands the composer back to a thread that was
  // already idle, which is not a reply landing.
  const previousStatus = useRef({ status, threadKey });

  useEffect(() => {
    const was = previousStatus.current;

    previousStatus.current = { status, threadKey };
    if (was.threadKey !== threadKey) return;
    if ((was.status !== "submitted" && was.status !== "streaming") || status !== "ready") return;
    const snapshot = getOnboardingSnapshot();
    const wantsBtw = pendingBtwRef.current;

    pendingBtwRef.current = false;
    if (snapshot.status !== "ready" || latest.current.paused) return;
    const candidates: ComposerLessonId[] = wantsBtw ? ["btw", "search-memory"] : ["search-memory"];
    const replied = { ...latest.current.context, hasReply: true };
    const id = candidates.find(
      (candidate) =>
        lessonPushAllowed(snapshot.state, candidate, latest.current.autoEligible, replied) &&
        !lessonContextBlock(candidate, replied) &&
        !snapshot.sessionHiddenTips.has(lessonSessionKey(candidate))
    );

    if (id) setPending({ id, kind: "after-reply", armedAt: Date.now() });
  }, [setPending, status, threadKey]);

  // A slip: plain Enter added a line to a one-line draft where the send key would have sent.
  // A pause or Backspace confirms it; any other key means the new line was wanted.
  useEffect(() => {
    if (!root) return;

    const disarm = () => {
      if (slipRef.current) window.clearTimeout(slipRef.current.timer);
      slipRef.current = null;
    };
    const confirm = () => {
      disarm();
      const snapshot = getOnboardingSnapshot();

      if (!snapshot.userId) return;
      void onboardingActions.lessonSlipped("send-key", snapshot.userId);
      if (
        !activeRef.current &&
        lessonPushAllowed(
          snapshot.state,
          "send-key",
          latest.current.autoEligible,
          latest.current.context
        ) &&
        !snapshot.sessionHiddenTips.has(lessonSessionKey("send-key"))
      ) {
        setPending({ id: "send-key", kind: "slip", armedAt: Date.now() });
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (slipRef.current) {
        if (event.key === "Backspace") confirm();
        else if (!["Shift", "Control", "Alt", "Meta"].includes(event.key)) disarm();

        return;
      }
      if (event.key !== "Enter" || event.repeat || isImeComposing(event)) return;
      // A slip is plain Enter; any modifier is a deliberate chord.
      if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
      // While a reply streams the send key couldn't have sent either.
      if (latest.current.paused || latest.current.busy) return;
      if (!binding || lessonContextBlock("send-key", latest.current.context)) return;
      const chord = chordFromEvent(event);

      // Plain Enter is part of the send key (a sequence's second step): never a slip.
      if (!chord || binding.steps.some((step) => stepMatches(step, chord))) return;
      const target = event.target instanceof HTMLElement ? event.target : null;

      if (!target?.closest('[contenteditable="true"], textarea')) return;
      if (root.querySelector(".core-input-slash-menu")) return;
      const anchor = root.ownerDocument.getSelection()?.anchorNode;
      const block = anchor instanceof Element ? anchor : anchor?.parentElement;

      if (block?.closest(ENTER_OWNING_BLOCKS)) return;
      const draft = draftText(root).trim();

      if (!draft || draft.includes("\n") || BLOCK_LINE.test(draft)) return;
      slipRef.current = { timer: window.setTimeout(confirm, motion.slipPauseMs) };
    };

    root.addEventListener("keydown", onKeyDown, true);

    return () => {
      root.removeEventListener("keydown", onKeyDown, true);
      disarm();
    };
  }, [binding, motion.slipPauseMs, root, setPending]);

  // Waiting to push: one listener set and one timer, only while a lesson is armed.
  const hasActive = active !== null;

  useEffect(() => {
    if (!pending || hasActive) return;
    const userId = onboarding.userId;

    if (!userId) return;
    let cancelled = false;
    let timer = 0;
    const waitsForPause = pending.kind === "after-reply";
    const markActive = () => {
      lastActivityRef.current = Date.now();
    };
    const listenerOptions: AddEventListenerOptions = { capture: true, passive: true };

    lastActivityRef.current = Date.now();
    if (waitsForPause) {
      for (const type of ACTIVITY_EVENTS)
        window.addEventListener(type, markActive, listenerOptions);
    }

    const ready = (now: number) => {
      const element = rootRef.current;
      const ctx = latest.current;

      if (!element || document.hidden || ctx.busy || ctx.voiceLive || ctx.paused) return false;
      if (waitsForPause) {
        if (now - pending.armedAt < timing.settleMs) return false;
        if (now - lastActivityRef.current < timing.idleMs || !ctx.draftEmpty) return false;
      }

      return (
        !blockedProbe(element, holdId) &&
        presentable(element) &&
        lessonDoable(element, pending.id, ctx.condensed)
      );
    };

    const tick = async () => {
      if (cancelled) return;
      const snapshot = getOnboardingSnapshot();
      const ctx = latest.current;
      const now = Date.now();

      if (
        snapshot.userId !== userId ||
        visitRef.current.shown ||
        !lessonPushAllowed(snapshot.state, pending.id, ctx.autoEligible, ctx.context) ||
        lessonContextBlock(pending.id, ctx.context) ||
        snapshot.sessionHiddenTips.has(lessonSessionKey(pending.id)) ||
        // Under the cooldown or the daily cap, this moment passes untaught.
        tipLogBlock(snapshot.state.tipLog, now, timing)
      ) {
        setPending(null);

        return;
      }

      if (ready(now)) {
        const claimed = await onboardingActions.claimLesson(
          userId,
          pending.id,
          ctx.autoEligible,
          () => !cancelled && !activeRef.current && ready(Date.now()),
          ctx.context
        );

        if (cancelled) return;
        if (claimed) {
          setPending(null);
          show(pending.id, "push", userId);

          return;
        }
      }
      // A slip is a moment: if it can't be taught now, it isn't taught.
      if (pending.kind === "slip") {
        setPending(null);

        return;
      }
      timer = window.setTimeout(tick, timing.pollMs);
    };

    timer = window.setTimeout(tick, waitsForPause ? timing.pollMs : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (waitsForPause) {
        for (const type of ACTIVITY_EVENTS) {
          window.removeEventListener(type, markActive, listenerOptions);
        }
      }
    };
  }, [
    blockedProbe,
    hasActive,
    holdId,
    onboarding.userId,
    pending,
    presentable,
    setPending,
    show,
    timing,
  ]);

  // Asked for (Guide, Aion, a guided run): show as soon as nothing outside the composer is in
  // the way. A run's next lesson also waits out a reply on its way, however long it takes.
  useEffect(() => {
    if (!pull) return;
    const inRun = pull.source === "run";
    let timer = 0;
    let since = pull.at;
    const tick = () => {
      const element = rootRef.current;
      const userId = getOnboardingSnapshot().userId;
      const ctx = latest.current;

      if (inRun && ctx.busy) since = Date.now();
      if (!element || !userId || Date.now() - since > LESSON_PULL_WAIT_MS) {
        setPull(null);
        if (inRun) close("silent");

        return;
      }

      if (!ctx.busy && !ctx.voiceLive && !blockedProbe(element, holdId) && presentable(element)) {
        setPull(null);
        if (activeRef.current) close("silent", { keepRun: inRun });
        if (show(pull.id, pull.source, userId)) {
          void onboardingActions.lessonViewed(pull.id, userId);
          if (TYPING_LESSONS.has(pull.id)) focusComposer(element);
        } else if (inRun) {
          // Its control isn't here (the search chips on a narrow layout): skip it.
          advanceRun();
        }

        return;
      }
      timer = window.setTimeout(tick, timing.pollMs);
    };

    timer = window.setTimeout(tick, 0);

    return () => window.clearTimeout(timer);
  }, [advanceRun, blockedProbe, close, holdId, presentable, pull, show, timing.pollMs]);

  // This composer can run lessons that are asked for.
  useEffect(() => {
    if (!root) return;
    const why = (id: ComposerLessonId): LessonUnavailableReason | null => {
      const ctx = latest.current;

      return (
        lessonContextBlock(id, ctx.context) ??
        (ctx.paused ? "blocked" : ctx.voiceLive ? "voice" : ctx.busy ? "busy" : null)
      );
    };

    return registerLessonHost({
      surface,
      supports: why,
      start: (id, source) => {
        const reason = why(id);

        if (reason) return { ok: false, reason };
        setPull({ id, source, at: Date.now() });

        return { ok: true };
      },
      startRun: (ids) => {
        const first = ids[0];
        const reason = first ? why(first) : "blocked";

        if (!first || reason) return { ok: false, reason: reason ?? "blocked" };
        runRef.current = { ids, index: 0 };
        setPull({ id: first, source: "run", at: Date.now() });

        return { ok: true };
      },
    });
  }, [root, surface]);

  // While a lesson is on screen: feature tips wait, and it ends if its moment passes.
  useEffect(() => {
    if (!hasActive) return;

    return holdOnboarding(holdId);
  }, [hasActive, holdId]);

  useEffect(() => {
    if (!active || !root) return;
    let failedChecks = 0;
    const check = () => {
      const ctx = latest.current;

      if (ctx.voiceLive) return close("silent");
      // A finished lesson's fact plays out; only a lesson still teaching gives way. A guided run
      // keeps teaching while a reply streams: the person is in the middle of it on purpose.
      const busyBlocks = ctx.busy && active.source !== "run";

      if (active.phase === "teach" && (busyBlocks || blockedProbe(root, holdId))) {
        return close("implicit");
      }
      // Two failed checks in a row tolerate a layout animation in between. The composer's own
      // menu may cover the shell while it is open (that is part of the thread lesson).
      failedChecks = presentable(root) || composerMenuOpen(root) ? 0 : failedChecks + 1;
      if (failedChecks >= 2) close("silent");
    };
    const interval = window.setInterval(check, timing.recheckMs);

    return () => window.clearInterval(interval);
  }, [active, blockedProbe, close, holdId, presentable, root, timing.recheckMs]);

  // Escape dismisses the lesson only from this composer, and only once the composer's own
  // panels (Options, the slash menu) have had it. Everywhere else, Escape is the page's.
  useEffect(() => {
    if (!root || !hasActive) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || isImeComposing(event)) return;
      const current = activeRef.current;

      if (!current || root.querySelector(`${OPTIONS_PANEL}, .core-input-slash-menu`)) return;
      event.preventDefault();
      close(current.phase === "teach" ? "declined" : "silent");
    };

    root.addEventListener("keydown", onKeyDown);

    return () => root.removeEventListener("keydown", onKeyDown);
  }, [close, hasActive, root]);

  // A finished lesson states what changed, holds, then leaves, or hands over to the run's next.
  useEffect(() => {
    if (active?.phase !== "done" && active?.phase !== "finished") return;
    const timer = window.setTimeout(() => {
      if (active.phase === "done" && advanceRun()) return;
      close("silent");
    }, motion.factHoldMs);

    return () => window.clearTimeout(timer);
  }, [active, advanceRun, close, motion.factHoldMs]);

  // The tab plays its exit, then unmounts.
  useEffect(() => {
    if (active || !view) return;
    const timer = window.setTimeout(() => setView(null), motion.exitMs);

    return () => window.clearTimeout(timer);
  }, [active, motion.exitMs, view]);

  // The keycaps echo the real keys while the send-key lesson is up.
  useEffect(() => {
    if (active?.id !== "send-key" || active.phase !== "teach") return;
    const down = (event: KeyboardEvent) => setPressed(pressedKeycaps(event, apple));
    const up = (event: KeyboardEvent) =>
      setPressed(
        pressedKeycaps(
          {
            key: "",
            shiftKey: event.shiftKey,
            ctrlKey: event.ctrlKey,
            altKey: event.altKey,
            metaKey: event.metaKey,
          },
          apple
        )
      );
    const clear = () => setPressed(new Set());

    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", clear);

    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", clear);
    };
  }, [active, apple]);

  // The cue: the real controls the lesson is about light up (see `.composer-tool-chip-host`).
  useEffect(() => {
    if (!active || active.phase !== "teach" || !root) return;
    const style = lessonMotionStyle(motion);
    let cued: HTMLElement[] = [];
    const clear = () => {
      for (const host of cued) {
        host.removeAttribute("data-lesson-cue");
        for (const name of Object.keys(style)) host.style.removeProperty(name);
      }
      cued = [];
    };
    const apply = () => {
      const targets = cueTargets(root, active);

      if (targets.length === cued.length && targets.every((host, index) => host === cued[index])) {
        return;
      }
      clear();
      for (const host of targets) {
        host.setAttribute("data-lesson-cue", "");
        for (const [name, value] of Object.entries(style)) host.style.setProperty(name, value);
      }
      cued = targets;
    };

    apply();
    // Compact layouts mount the chips when Options opens.
    const observer = new MutationObserver(apply);

    observer.observe(root, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
      clear();
    };
  }, [active, motion, root]);

  const parts = view ? partsFor(view) : [];
  const open = active !== null;
  const tab = view ? (
    <div className="composer-lesson-anchor">
      <div
        ref={tabRef}
        aria-hidden={open ? undefined : true}
        aria-label="Composer lesson"
        className={cn(
          glassPreview({ depth: "floating", border: "all" }),
          "core-input-tab composer-lesson-tab",
          "data-[state=open]:animate-in data-[state=open]:fade-in-0",
          "motion-safe:data-[state=open]:slide-in-from-bottom-1",
          "data-[state=closed]:animate-out data-[state=closed]:fade-out-0"
        )}
        data-composer-lesson={view.id}
        data-phase={view.phase}
        data-state={open ? "open" : "closed"}
        inert={!open}
        role="group"
        style={
          {
            bottom: -VOICE_BAR_TUCK_PX,
            minHeight: VOICE_BAR_HEIGHT_PX,
            paddingBottom: VOICE_BAR_TUCK_PX,
            ...lessonMotionStyle(motion),
          } as CSSProperties
        }
      >
        {view.run ? <LessonRunDots phase={view.phase} run={view.run} /> : null}
        {view.phase === "teach" ? (
          <>
            <LessonLine parts={parts} pressed={pressed} />
            <span className="sr-only">{lessonPartsText(parts)}</span>
            <button
              aria-label={keyboard ? "Esc, hide this lesson" : "Hide this lesson"}
              className="composer-lesson-dismiss organic-focus"
              type="button"
              onClick={() => close("declined")}
            >
              {keyboard ? <LessonKeycap label="Esc" /> : <span className="text-2xs">Hide</span>}
            </button>
          </>
        ) : (
          <>
            {/* The sweep marks one lesson done; the run's closing line arrives without one. */}
            {view.phase === "done" ? <span aria-hidden className="composer-lesson-sweep" /> : null}
            <span className="composer-lesson-line">{view.fact}</span>
          </>
        )}
      </div>
    </div>
  ) : null;

  return (
    <>
      <span ref={hostRef} className="contents" />
      <span aria-atomic aria-live="polite" className="sr-only" role="status">
        {announcement}
      </span>
      {tab ? (view?.slot ? createPortal(tab, view.slot) : tab) : null}
    </>
  );
}
