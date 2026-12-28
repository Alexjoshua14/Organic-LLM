import { afterEach, describe, expect, test } from "bun:test";

import { resolveSubmitBinding } from "@/lib/core-input/submit-binding";
import { createComposerSignals, startsWithBtw } from "@/lib/onboarding/composer-signals";
import {
  claimLesson,
  lessonContextBlock,
  lessonPushAllowed,
  type LessonContext,
} from "@/lib/onboarding/lesson-pacing";
import {
  lessonAvailability,
  registerLessonHost,
  resetLessonHostsForTests,
  startLesson,
  startLessonRun,
} from "@/lib/onboarding/lesson-runtime";
import {
  LESSON_MAX_SHOWS,
  LESSON_QUIET_MS,
  completeLesson,
  declineLesson,
  getLessonRecord,
  lessonMayPush,
  lessonStatus,
  localDay,
  recordLessonImplicitClose,
  recordLessonShown,
  recordLessonSlip,
  recordLessonUse,
  recordLessonViewed,
} from "@/lib/onboarding/lesson-state";
import {
  COMPOSER_LESSON_IDS,
  COMPOSER_LESSONS,
  SEARCH_MEMORY_OPTIONS_STEP,
  STATIC_LESSON_INSTRUCTIONS,
  lessonPartsText,
  sendKeyFact,
  sendKeyInstruction,
} from "@/lib/onboarding/lessons";
import { holdOnboarding, isOnboardingHeld } from "@/lib/onboarding/onboarding-blockers";
import {
  createOnboardingState,
  parseOnboardingState,
  replayOnboarding,
  setTipsEnabled,
  type OnboardingState,
} from "@/lib/onboarding/onboarding-state";
import { tipLogBlock } from "@/lib/onboarding/tip-pacing";
import { TIP_TIMING } from "@/lib/onboarding/tip-timing";

const NOW = new Date(2027, 0, 12, 10).getTime();
const DAY = 24 * 60 * 60 * 1000;

function useOnDays(state: OnboardingState, days: number[], perDay = 1) {
  let next = state;

  for (const day of days) {
    for (let index = 0; index < perDay; index += 1) {
      next = recordLessonUse(next, "send-key", NOW + day * DAY + index * 60_000);
    }
  }

  return next;
}

describe("lesson state storage", () => {
  test("older state without lessons parses to an empty record", () => {
    expect(parseOnboardingState(JSON.stringify({ v: 1 }))?.lessons).toEqual({});
  });

  test("a malformed lesson resets only itself; a malformed map resets to empty", () => {
    const stored = {
      v: 1,
      lessons: { btw: { shows: "lots" }, "send-key": { version: 1, completedAt: NOW } },
    };
    const parsed = parseOnboardingState(JSON.stringify(stored));

    expect(parsed?.lessons.btw?.shows).toBe(0);
    expect(parsed?.lessons["send-key"]?.completedAt).toBe(NOW);
    expect(parseOnboardingState(JSON.stringify({ v: 1, lessons: 4 }))?.lessons).toEqual({});
  });

  test("round-trips lesson progress", () => {
    const state = completeLesson(createOnboardingState(), "btw", NOW);

    expect(parseOnboardingState(JSON.stringify(state))).toEqual(state);
  });
});

describe("lesson reducers", () => {
  test("completing and declining are versioned and idempotent", () => {
    const done = completeLesson(createOnboardingState(), "btw", NOW);

    expect(completeLesson(done, "btw", NOW + 1)).toBe(done);
    expect(declineLesson(done, "btw", NOW + 1)).toBe(done);
    expect(lessonStatus(done, "btw")).toBe("practising");
    expect(lessonMayPush(done, "btw")).toBe(false);

    const outdated: OnboardingState = {
      ...done,
      lessons: { btw: { ...getLessonRecord(done, "btw"), version: 0 } },
    };

    expect(lessonMayPush(outdated, "btw")).toBe(false); // `after` lessons still pending
  });

  test("a record from an older lesson version reads as fresh", () => {
    let state = createOnboardingState();

    state = recordLessonShown(state, "search-memory", NOW);
    state = recordLessonImplicitClose(state, "search-memory", NOW);
    state = completeLesson(state, "search-memory", NOW);
    const outdated: OnboardingState = {
      ...state,
      lessons: { "search-memory": { ...getLessonRecord(state, "search-memory"), version: 0 } },
    };
    const record = getLessonRecord(outdated, "search-memory");

    expect(record.version).toBe(COMPOSER_LESSONS["search-memory"].version);
    expect(record.shows).toBe(0);
    expect(record.implicitCloses).toBe(0);
    expect(record.completedAt).toBeUndefined();
    expect(lessonMayPush(outdated, "search-memory")).toBe(true);
    // A write stores the current version, so the next read keeps what it wrote.
    const shown = recordLessonShown(outdated, "search-memory", NOW + 1);

    expect(getLessonRecord(shown, "search-memory").shows).toBe(1);
  });

  test("a prerequisite this composer can never show counts as met", () => {
    const searched = completeLesson(createOnboardingState(), "search-memory", NOW);

    // send-key is still pending, so btw waits for it…
    expect(lessonMayPush(searched, "btw")).toBe(false);
    // …unless send-key can't run here (Enter sends, or a touch device).
    expect(lessonMayPush(searched, "btw", (before) => before === "send-key")).toBe(true);

    const enterSends: LessonContext = {
      surface: "arcadia",
      keyboard: true,
      enterSends: true,
      hasReply: true,
    };

    expect(lessonPushAllowed(searched, "btw", true)).toBe(false);
    expect(lessonPushAllowed(searched, "btw", true, enterSends)).toBe(true);
    expect(lessonPushAllowed(searched, "btw", true, { ...enterSends, enterSends: false })).toBe(
      false
    );
  });

  test("the second implicit close declines the lesson", () => {
    const once = recordLessonImplicitClose(createOnboardingState(), "search-memory", NOW);

    expect(lessonMayPush(once, "search-memory")).toBe(true);

    const twice = recordLessonImplicitClose(once, "search-memory", NOW + 1);

    expect(getLessonRecord(twice, "search-memory").declinedAt).toBe(NOW + 1);
    expect(lessonMayPush(twice, "search-memory")).toBe(false);
  });

  test(`a lesson pushes at most ${LESSON_MAX_SHOWS} times; asking for it spends nothing`, () => {
    let state = createOnboardingState();

    for (let index = 0; index < LESSON_MAX_SHOWS; index += 1) {
      state = recordLessonShown(state, "search-memory", NOW + index);
    }
    expect(lessonMayPush(state, "search-memory")).toBe(false);

    const viewed = recordLessonViewed(createOnboardingState(), "search-memory", NOW);

    expect(getLessonRecord(viewed, "search-memory").shows).toBe(0);
    expect(viewed.tipLog).toEqual([]);
  });

  test("btw waits for send-key and search-memory to finish or be declined", () => {
    let state = createOnboardingState();

    expect(lessonMayPush(state, "btw")).toBe(false);
    state = completeLesson(state, "send-key", NOW);
    expect(lessonMayPush(state, "btw")).toBe(false);
    state = declineLesson(state, "search-memory", NOW);
    expect(lessonMayPush(state, "btw")).toBe(true);
  });

  test("pull-only lessons never push", () => {
    expect(lessonMayPush(createOnboardingState(), "thread-reference")).toBe(false);
  });
});

describe("mastery", () => {
  test("an unprompted use before any lesson finishes it as observed", () => {
    const state = recordLessonUse(createOnboardingState(), "send-key", NOW);
    const record = getLessonRecord(state, "send-key");

    expect(record.via).toBe("observed");
    expect(lessonMayPush(state, "send-key")).toBe(false);
    expect(lessonStatus(state, "send-key")).toBe("practising");
  });

  test("uses soon after the lesson was on screen are prompted and not counted", () => {
    const shown = recordLessonViewed(createOnboardingState(), "send-key", NOW);
    const done = completeLesson(shown, "send-key", NOW + 1000);
    const used = recordLessonUse(done, "send-key", NOW + LESSON_QUIET_MS - 1);

    expect(used).toBe(done);
    expect(
      getLessonRecord(recordLessonUse(done, "send-key", NOW + LESSON_QUIET_MS), "send-key").uses
    ).toBe(1);
  });

  test("send-key is learned after 5 counted sends across 2 days", () => {
    const oneDay = useOnDays(createOnboardingState(), [0], 6);

    expect(lessonStatus(oneDay, "send-key")).toBe("practising");

    const twoDays = useOnDays(createOnboardingState(), [0, 1], 3);

    expect(lessonStatus(twoDays, "send-key")).toBe("learned");
  });

  test("once learned, uses change nothing, so nothing is written", () => {
    const learned = useOnDays(createOnboardingState(), [0, 1], 3);

    expect(recordLessonUse(learned, "send-key", NOW + 3 * DAY)).toBe(learned);
  });

  test("a slip resets the streak and clears learned", () => {
    const learned = useOnDays(createOnboardingState(), [0, 1], 3);
    const slipped = recordLessonSlip(learned, "send-key", NOW + 2 * DAY);

    expect(lessonStatus(slipped, "send-key")).toBe("practising");
    expect(getLessonRecord(slipped, "send-key").streak).toBe(0);

    const again = useOnDays(slipped, [3], 4);

    expect(lessonStatus(again, "send-key")).toBe("practising");
    expect(lessonStatus(recordLessonUse(again, "send-key", NOW + 4 * DAY), "send-key")).toBe(
      "learned"
    );
  });

  test("use days are deduplicated and bounded", () => {
    const state = useOnDays(createOnboardingState(), [0, 0, 1, 2, 3, 4, 5], 1);
    const record = getLessonRecord(recordLessonSlip(state, "send-key", NOW), "send-key");

    expect(new Set(record.useDays).size).toBe(record.useDays.length);
    expect(record.useDays.length).toBeLessThanOrEqual(4);
    expect(localDay(NOW)).toBe("2027-01-12");
  });

  test("replay makes lessons new again but keeps what was learned", () => {
    const learned = useOnDays(createOnboardingState(), [0, 1], 3);
    const declined = declineLesson(learned, "search-memory", NOW);
    const replayed = replayOnboarding(declined, NOW + DAY);

    expect(lessonStatus(replayed, "send-key")).toBe("learned");
    expect(getLessonRecord(replayed, "search-memory").declinedAt).toBeUndefined();
    expect(lessonMayPush(replayed, "search-memory")).toBe(true);
  });
});

describe("lesson pacing", () => {
  const context: LessonContext = {
    surface: "arcadia",
    keyboard: true,
    enterSends: false,
    hasReply: true,
  };

  test("context: surface, keyboard, send key and reply", () => {
    expect(lessonContextBlock("send-key", context)).toBeNull();
    expect(lessonContextBlock("send-key", { ...context, surface: "chat" })).toBe("surface");
    expect(lessonContextBlock("send-key", { ...context, keyboard: false })).toBe("keyboard");
    expect(lessonContextBlock("send-key", { ...context, enterSends: true })).toBe("enter-sends");
    expect(lessonContextBlock("btw", { ...context, hasReply: false })).toBe("no-reply");
    expect(lessonContextBlock("search-memory", { ...context, keyboard: false })).toBeNull();
  });

  test("tips off stops pushes; only `everyone` lessons skip the new-account window", () => {
    const state = createOnboardingState();

    expect(lessonPushAllowed(setTipsEnabled(state, false), "send-key", true)).toBe(false);
    expect(lessonPushAllowed(state, "send-key", false)).toBe(true);
    expect(lessonPushAllowed(state, "search-memory", false)).toBe(false);
    expect(lessonPushAllowed(state, "search-memory", true)).toBe(true);
  });

  test("a claim counts the show and logs it with tips; the cooldown is shared", () => {
    const claimed = claimLesson(createOnboardingState(), "send-key", NOW, false);

    expect(getLessonRecord(claimed, "send-key").shows).toBe(1);
    expect(claimed.tipLog).toEqual([NOW]);
    expect(claimLesson(claimed, "search-memory", NOW + 1000, true)).toBe(claimed);
    expect(tipLogBlock(claimed.tipLog, NOW + TIP_TIMING.cooldownMs)).toBeNull();
  });

  test("a claim fails when the window cap is spent", () => {
    const state = {
      ...createOnboardingState(),
      tipLog: [NOW - 3 * TIP_TIMING.cooldownMs, NOW - 2 * TIP_TIMING.cooldownMs],
    };

    expect(tipLogBlock(state.tipLog, NOW)).toBe("window-cap");
    expect(claimLesson(state, "send-key", NOW, true)).toBe(state);
  });
});

describe("lesson copy", () => {
  test("the send-key lesson names the person's own keys", () => {
    const shiftEnter = resolveSubmitBinding(undefined);

    expect(lessonPartsText(sendKeyInstruction(shiftEnter, false))).toBe(
      "Enter adds a line. To send, hold Shift and press Enter."
    );
    expect(sendKeyInstruction(shiftEnter, true)).toContainEqual({ keys: ["⇧ Shift"] });
    expect(lessonPartsText(sendKeyInstruction(shiftEnter, false, true))).toBe(
      "Write a line, then hold Shift and press Enter."
    );
    expect(sendKeyFact(shiftEnter, false)).toBe("Shift+Enter sends. Enter adds a line.");
    // Facts are read aloud too, so keys are words on a Mac as well.
    expect(sendKeyFact(shiftEnter, true)).toBe("Shift+Enter sends. Enter adds a line.");

    const modEnter = resolveSubmitBinding({ kind: "preset", preset: "mod-enter" });

    expect(sendKeyInstruction(modEnter, true)).toContainEqual({ keys: ["⌘ Command"] });
    expect(sendKeyInstruction(modEnter, false)).toContainEqual({ keys: ["Ctrl"] });
  });

  test("spoken lesson text uses the controls' own names and ends every sentence", () => {
    expect(lessonPartsText(STATIC_LESSON_INSTRUCTIONS["search-memory"])).toBe(
      "Tap Web search or Memory to switch it."
    );
    expect(lessonPartsText(SEARCH_MEMORY_OPTIONS_STEP)).toBe(
      "Open Options to find Web search and Memory."
    );
    expect(lessonPartsText(STATIC_LESSON_INSTRUCTIONS.btw)).toBe(
      "Type /btw and a question to ask on the side."
    );
  });

  test("a two-step send key is taught as a sequence", () => {
    const chord = (code: string, key: string) => ({
      code,
      key,
      ctrl: true,
      alt: false,
      shift: false,
      meta: false,
    });
    const sequence = resolveSubmitBinding({
      kind: "custom",
      steps: [chord("KeyX", "x"), chord("KeyS", "s")],
    });

    expect(lessonPartsText(sendKeyInstruction(sequence, false))).toBe(
      "Enter adds a line. To send, press Ctrl+X, then Ctrl+S."
    );
  });

  test("every lesson has a title, a summary and at least one surface", () => {
    for (const id of COMPOSER_LESSON_IDS) {
      const lesson = COMPOSER_LESSONS[id];

      expect(lesson.id).toBe(id);
      expect(lesson.title.length).toBeGreaterThan(0);
      expect(lesson.summary.length).toBeGreaterThan(0);
      expect(lesson.surfaces.length).toBeGreaterThan(0);
    }
  });
});

describe("composer signals", () => {
  test("listeners receive signals until they unsubscribe", () => {
    const signals = createComposerSignals();
    const seen: string[] = [];
    const stop = signals.subscribe((signal) => seen.push(signal.type));

    signals.emit({ type: "thread-reference" });
    stop();
    signals.emit({ type: "thread-reference" });

    expect(seen).toEqual(["thread-reference"]);
  });

  test("btw is recognised only as a leading word", () => {
    expect(startsWithBtw("btw, what was the first source?")).toBe(true);
    expect(startsWithBtw("BTW: unrelated")).toBe(true);
    expect(startsWithBtw("btwx")).toBe(false);
    expect(startsWithBtw("by the way btw ")).toBe(false);
  });
});

describe("lesson runtime", () => {
  afterEach(() => resetLessonHostsForTests());

  test("no composer, then the newest composer that can show it", () => {
    expect(lessonAvailability("btw")).toBe("no-composer");

    const started: string[] = [];
    const stopChat = registerLessonHost({
      surface: "chat",
      supports: (id) => (id === "btw" ? "surface" : null),
      start: (id) => {
        started.push(`chat:${id}`);

        return { ok: true };
      },
      startRun: () => ({ ok: true }),
    });

    expect(lessonAvailability("btw")).toBe("surface");
    expect(startLesson("btw", "aion")).toEqual({ ok: false, reason: "surface" });

    registerLessonHost({
      surface: "arcadia",
      supports: () => null,
      start: (id) => {
        started.push(`arcadia:${id}`);

        return { ok: true };
      },
      startRun: () => ({ ok: true }),
    });

    expect(startLesson("search-memory", "guide")).toEqual({ ok: true });
    stopChat();
    expect(started).toEqual(["arcadia:search-memory"]);
  });

  test("a guided run leaves out what this composer can't teach, and needs one it can", () => {
    expect(startLessonRun()).toEqual({ ok: false, reason: "no-composer" });

    const runs: string[][] = [];

    registerLessonHost({
      surface: "chat",
      supports: (id) => (id === "btw" || id === "send-key" ? "surface" : null),
      start: () => ({ ok: true }),
      startRun: (ids) => {
        runs.push([...ids]);

        return { ok: true };
      },
    });

    expect(startLessonRun()).toEqual({ ok: true });
    expect(runs).toEqual([["search-memory", "thread-reference"]]);
    expect(startLessonRun(["btw"])).toEqual({ ok: false, reason: "surface" });
  });
});

describe("onboarding holds", () => {
  test("a holder can ignore its own hold", () => {
    const release = holdOnboarding("composer-lesson");

    expect(isOnboardingHeld()).toBe(true);
    expect(isOnboardingHeld("composer-lesson")).toBe(false);

    const other = holdOnboarding("metrics-notice");

    expect(isOnboardingHeld("composer-lesson")).toBe(true);
    other();
    release();
    expect(isOnboardingHeld()).toBe(false);
  });
});
