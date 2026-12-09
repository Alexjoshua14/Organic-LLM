"use client";

import "./composer-lessons.css";

import { Popover } from "radix-ui";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";

import { LessonKeycap, LessonLine } from "./lesson-line";

import { glassPreview } from "@/components/design-system/primitives";
import { useOnboarding } from "@/components/onboarding/onboarding-context";
import { VOICE_BAR_HEIGHT_PX, VOICE_BAR_TUCK_PX } from "@/components/voice/voice-live-bar-timing";
import { useVoiceSessionOptional } from "@/components/voice/voice-session-provider";
import { useSubmitOnEnter } from "@/hooks/use-mobile";
import { useIsApplePlatform, useOnboardingSnapshot } from "@/hooks/use-onboarding";
import { plainEnterSends, type SubmitBinding } from "@/lib/core-input/submit-binding";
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

type LessonSource = "push" | LessonPullSource;

type ActiveLesson = {
  id: ComposerLessonId;
  source: LessonSource;
  /** search-memory on a compact layout: 0 points at Options, 1 at the chips inside it. */
  step: 0 | 1;
  phase: "teach" | "done";
  fact: string | null;
  userId: string;
  shell: HTMLElement;
  slot: HTMLElement | null;
};

type PendingPush = { id: ComposerLessonId; kind: "slip" | "after-reply"; armedAt: number };
type PendingPull = { id: ComposerLessonId; source: LessonPullSource; at: number };

/**
 * True while something outside this composer is open (a dialog, menu, sheet, a feature tip) or
 * another notice holds onboarding. This composer's own panels (Options, the slash menu) and the
 * lesson's own hold do not count: they cover the tab, they don't end it.
 */
export function lessonBlockedOutside(root: HTMLElement, holdId: string): boolean {
  if (isOnboardingHeld(holdId)) return true;
  const doc = root.ownerDocument;

  if (doc.body?.hasAttribute("data-scroll-locked")) return true;
  if (doc.querySelector('[data-feature-tip][data-state="open"]')) return true;

  for (const element of doc.querySelectorAll(BLOCKING_SELECTORS)) {
    if (!root.contains(element)) return true;
  }

  return false;
}

function cueTargets(root: HTMLElement, lesson: ActiveLesson): HTMLElement[] {
  if (lesson.id !== "search-memory" || lesson.phase !== "teach") return [];
  const controls =
    lesson.step === 0
      ? [root.querySelector<HTMLElement>('button[aria-label="Composer options"]')]
      : [...root.querySelectorAll<HTMLElement>('[data-chip="search"], [data-chip="memory"]')];

  return controls
    .map((control) => control?.closest<HTMLElement>(".composer-tool-chip-host") ?? null)
    .filter((host): host is HTMLElement => host != null);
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

  const [active, setActiveState] = useState<ActiveLesson | null>(null);
  /** What the tab shows; kept through the exit animation after `active` clears. */
  const [view, setView] = useState<ActiveLesson | null>(null);
  const activeRef = useRef<ActiveLesson | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [pressed, setPressed] = useState<ReadonlySet<string>>(() => new Set());
  const [pending, setPendingState] = useState<PendingPush | null>(null);
  const [pull, setPull] = useState<PendingPull | null>(null);
  const pendingBtwRef = useRef(false);
  const slipRef = useRef<{ timer: number } | null>(null);
  const visitRef = useRef({ threadKey, shown: false });
  const lastActivityRef = useRef(0);

  const setActive = useCallback((next: ActiveLesson | null) => {
    activeRef.current = next;
    setActiveState(next);
    if (next) setView(next);
  }, []);

  const setPending = useCallback((next: PendingPush | null) => {
    setPendingState((current) => (current?.id === next?.id && next ? current : next));
  }, []);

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
   * but only for pushed lessons: an asked-for lesson just closes.
   */
  const close = useCallback(
    (reason: "declined" | "implicit" | "silent") => {
      const current = activeRef.current;

      if (!current) return;
      if (current.source === "push" && current.phase === "teach") {
        if (reason === "declined")
          void onboardingActions.lessonDeclined(current.id, current.userId);
        if (reason === "implicit")
          onboardingActions.lessonClosedImplicitly(current.id, current.userId);
      }
      setAnnouncement("");
      setPressed(new Set());
      setActive(null);
    },
    [setActive]
  );

  const complete = useCallback(
    (current: ActiveLesson, fact: string) => {
      void onboardingActions.lessonCompleted(current.id, current.userId);
      setPressed(new Set());
      setActive({ ...current, phase: "done", fact });
      setAnnouncement(fact);
    },
    [setActive]
  );

  const show = useCallback(
    (id: ComposerLessonId, source: LessonSource, userId: string): boolean => {
      const element = rootRef.current;
      const shell = element?.querySelector<HTMLElement>("[data-prompt-input-shell]");

      if (!element || !shell) return false;
      const optionsOpen = element.querySelector(".core-input-options-panel") != null;
      const lesson: ActiveLesson = {
        id,
        source,
        step: id === "search-memory" && latest.current.condensed && !optionsOpen ? 0 : 1,
        phase: "teach",
        fact: null,
        userId,
        shell,
        slot: element.querySelector<HTMLElement>("[data-core-input-panel-slot]"),
      };

      // The chips have to exist for the search lesson to be doable here.
      if (id === "search-memory" && cueTargets(element, lesson).length === 0) return false;

      visitRef.current.shown = true;
      setActive(lesson);
      setAnnouncement(
        `${lessonPartsText(partsFor(lesson))}${keyboard ? " Press Escape to hide." : ""}`
      );

      return true;
    },
    [keyboard, partsFor, setActive]
  );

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
            if (current) close("implicit");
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
            const step = signal.open ? 1 : 0;

            if (current.step !== step) {
              const next = { ...current, step } as ActiveLesson;

              setActive(next);
              setAnnouncement(lessonPartsText(partsFor(next)));
            }

            return;
          }
        }
      }),
    [apple, binding, close, complete, partsFor, setActive, setPending, signals]
  );

  // A reply landed: the moment for a reply-time lesson (after a pause, with the draft empty).
  const previousStatus = useRef(status);

  useEffect(() => {
    const was = previousStatus.current;

    previousStatus.current = status;
    if ((was !== "submitted" && was !== "streaming") || status !== "ready") return;
    const snapshot = getOnboardingSnapshot();
    const wantsBtw = pendingBtwRef.current;

    pendingBtwRef.current = false;
    if (snapshot.status !== "ready" || latest.current.paused) return;
    const candidates: ComposerLessonId[] = wantsBtw ? ["btw", "search-memory"] : ["search-memory"];
    const id = candidates.find(
      (candidate) =>
        lessonPushAllowed(snapshot.state, candidate, latest.current.autoEligible) &&
        !lessonContextBlock(candidate, { ...latest.current.context, hasReply: true }) &&
        !snapshot.sessionHiddenTips.has(lessonSessionKey(candidate))
    );

    if (id) setPending({ id, kind: "after-reply", armedAt: Date.now() });
  }, [setPending, status]);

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
        lessonPushAllowed(snapshot.state, "send-key", latest.current.autoEligible) &&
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
      if (event.key !== "Enter" || event.repeat) return;
      if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.isComposing || event.keyCode === 229) return;
      if (latest.current.paused) return;
      if (!binding || lessonContextBlock("send-key", latest.current.context)) return;
      // A sequence that starts with plain Enter holds it instead of adding a line.
      const [first] = binding.steps;

      if (first.code === "Enter" && !first.ctrl && !first.alt && !first.shift && !first.meta) {
        return;
      }
      const target = event.target instanceof HTMLElement ? event.target : null;

      if (!target?.closest('[contenteditable="true"], textarea')) return;
      if (root.querySelector(".core-input-slash-menu")) return;
      if (root.ownerDocument.getSelection()?.anchorNode?.parentElement?.closest("pre")) return;
      const draft = draftText(root);

      if (!draft.trim() || draft.trim().includes("\n")) return;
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

      return !blockedProbe(element, holdId) && presentable(element);
    };

    const tick = async () => {
      if (cancelled) return;
      const snapshot = getOnboardingSnapshot();
      const ctx = latest.current;

      if (
        snapshot.userId !== userId ||
        visitRef.current.shown ||
        !lessonPushAllowed(snapshot.state, pending.id, ctx.autoEligible) ||
        lessonContextBlock(pending.id, ctx.context) ||
        snapshot.sessionHiddenTips.has(lessonSessionKey(pending.id))
      ) {
        setPending(null);

        return;
      }
      const now = Date.now();

      if (ready(now) && !tipLogBlock(snapshot.state.tipLog, now, timing)) {
        const claimed = await onboardingActions.claimLesson(
          userId,
          pending.id,
          ctx.autoEligible,
          () => !cancelled && !activeRef.current && ready(Date.now())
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

  // Asked for (Guide, Aion): show as soon as nothing outside the composer is in the way.
  useEffect(() => {
    if (!pull) return;
    let timer = 0;
    const tick = () => {
      const element = rootRef.current;
      const userId = getOnboardingSnapshot().userId;

      if (!element || !userId || Date.now() - pull.at > LESSON_PULL_WAIT_MS) {
        setPull(null);

        return;
      }
      if (!latest.current.busy && !blockedProbe(element, holdId) && presentable(element)) {
        setPull(null);
        if (activeRef.current) close("silent");
        if (show(pull.id, pull.source, userId)) {
          void onboardingActions.lessonViewed(pull.id, userId);
          if (TYPING_LESSONS.has(pull.id)) focusComposer(element);
        }

        return;
      }
      timer = window.setTimeout(tick, timing.pollMs);
    };

    timer = window.setTimeout(tick, 0);

    return () => window.clearTimeout(timer);
  }, [blockedProbe, close, holdId, presentable, pull, show, timing.pollMs]);

  // This composer can run lessons that are asked for.
  useEffect(() => {
    if (!root) return;
    const why = (id: ComposerLessonId): LessonUnavailableReason | null =>
      lessonContextBlock(id, latest.current.context) ??
      (latest.current.paused ? "blocked" : latest.current.busy ? "busy" : null);

    return registerLessonHost({
      surface,
      supports: why,
      start: (id, source) => {
        const reason = why(id);

        if (reason) return { ok: false, reason };
        setPull({ id, source, at: Date.now() });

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
      // A finished lesson's fact plays out; only a lesson still teaching gives way.
      if (active.phase === "teach" && (ctx.busy || blockedProbe(root, holdId))) {
        return close("implicit");
      }
      // Two failed checks in a row tolerate a layout animation in between.
      failedChecks = presentable(root) ? 0 : failedChecks + 1;
      if (failedChecks >= 2) close("silent");
    };
    const interval = window.setInterval(check, timing.recheckMs);

    return () => window.clearInterval(interval);
  }, [active, blockedProbe, close, holdId, presentable, root, timing.recheckMs]);

  // A finished lesson states what changed, holds, then leaves.
  useEffect(() => {
    if (active?.phase !== "done") return;
    const timer = window.setTimeout(() => close("silent"), motion.factHoldMs);

    return () => window.clearTimeout(timer);
  }, [active, close, motion.factHoldMs]);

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

  const anchorRef = useMemo(() => ({ current: view?.shell ?? null }), [view?.shell]);
  const parts = view ? partsFor(view) : [];

  return (
    <>
      <span ref={hostRef} className="contents" />
      <span aria-atomic aria-live="polite" className="sr-only" role="status">
        {announcement}
      </span>
      {view ? (
        <Popover.Root modal={false} open={active !== null}>
          <Popover.Anchor virtualRef={anchorRef} />
          <Popover.Portal container={view.slot}>
            <Popover.Content
              aria-label="Composer lesson"
              align="start"
              avoidCollisions={false}
              className={cn(
                glassPreview({ depth: "floating", border: "all" }),
                "core-input-tab composer-lesson-tab",
                "data-[state=open]:animate-in data-[state=open]:fade-in-0",
                "motion-safe:data-[state=open]:slide-in-from-bottom-1",
                "data-[state=closed]:animate-out data-[state=closed]:fade-out-0"
              )}
              data-composer-lesson={view.id}
              data-phase={view.phase}
              role="group"
              side="top"
              sideOffset={-VOICE_BAR_TUCK_PX}
              style={
                {
                  minHeight: VOICE_BAR_HEIGHT_PX,
                  paddingBottom: VOICE_BAR_TUCK_PX,
                  ...lessonMotionStyle(motion),
                } as CSSProperties
              }
              onCloseAutoFocus={(event) => event.preventDefault()}
              onEscapeKeyDown={(event) => {
                const current = activeRef.current;
                const focus = root?.ownerDocument.activeElement;

                // Escape declines only from the composer (or the tab), never from elsewhere.
                if (!current || !root || !focus || !root.contains(focus)) {
                  event.preventDefault();

                  return;
                }
                close(current.phase === "teach" ? "declined" : "silent");
              }}
              onFocusOutside={(event) => event.preventDefault()}
              onInteractOutside={(event) => event.preventDefault()}
              onOpenAutoFocus={(event) => event.preventDefault()}
              onPointerDownOutside={(event) => event.preventDefault()}
            >
              {view.phase === "teach" ? (
                <>
                  <LessonLine parts={parts} pressed={pressed} />
                  <button
                    aria-label="Hide this lesson"
                    className="composer-lesson-dismiss organic-focus"
                    type="button"
                    onClick={() => close("declined")}
                  >
                    {keyboard ? (
                      <LessonKeycap label="Esc" />
                    ) : (
                      <span className="text-2xs">Hide</span>
                    )}
                  </button>
                </>
              ) : (
                <span aria-hidden className="composer-lesson-line composer-lesson-fact">
                  {view.fact}
                </span>
              )}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      ) : null}
    </>
  );
}
