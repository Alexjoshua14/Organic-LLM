import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";

import { GuideComposerTab } from "@/components/onboarding/guide-composer-tab";
import { ComposerLessonCard } from "@/components/onboarding/lessons/composer-lesson-card";
import {
  ComposerLessonLayer,
  lessonBlockedOutside,
} from "@/components/onboarding/lessons/composer-lesson-layer";
import {
  OnboardingContext,
  type OnboardingContextValue,
} from "@/components/onboarding/onboarding-context";
import { resolveSubmitBinding } from "@/lib/core-input/submit-binding";
import { SubmitKeySetting } from "@/components/settings/submit-key-setting";
import { createShowComposerLessonTool } from "@/lib/llm/composer-lesson-tool";
import { createComposerSignals, type ComposerSignals } from "@/lib/onboarding/composer-signals";
import { LESSON_MOTION, type LessonMotion } from "@/lib/onboarding/lesson-motion";
import { LESSON_RUN_DONE } from "@/lib/onboarding/lessons";
import { resetLessonHostsForTests, startLessonRun } from "@/lib/onboarding/lesson-runtime";
import { getLessonRecord, lessonStatus } from "@/lib/onboarding/lesson-state";
import {
  connectOnboardingStore,
  getOnboardingSnapshot,
  resetOnboardingStoreForTests,
} from "@/lib/onboarding/onboarding-store";
import { TIP_TIMING, type TipTiming } from "@/lib/onboarding/tip-timing";

import { render } from "../helpers/render";

/** Production rules with the clocks shortened so tests do not sleep for seconds. */
const FAST: TipTiming = {
  ...TIP_TIMING,
  settleMs: 0,
  idleMs: 0,
  cooldownMs: 0,
  pollMs: 5,
  recheckMs: 20,
  enterMs: 0,
  exitMs: 0,
};
const FAST_MOTION: LessonMotion = { ...LESSON_MOTION, factHoldMs: 40, slipPauseMs: 30 };

const context: OnboardingContextValue = {
  autoEligible: true,
  signedIn: true,
  guideOpen: false,
  guideTab: "composer",
  openGuide: () => {},
  setGuideOpen: () => {},
  setGuideTab: () => {},
};

function memoryStorage(): Storage {
  const map = new Map<string, string>();

  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => void map.delete(key),
    setItem: (key, value) => void map.set(key, value),
  };
}

const SHIFT_ENTER = resolveSubmitBinding(undefined);

function Chip({ chip, on }: { chip: string; on: boolean }) {
  return (
    <span className="composer-tool-chip-host">
      <span className="composer-tool-chip-stage">
        <span className={on ? "lumen-rim-backlight lumen-rim-backlight--on" : "lumen-rim-backlight"} />
        <button data-chip={chip} type="button">
          {chip}
        </button>
      </span>
    </span>
  );
}

let setStatus: (status: string) => void = () => {};
let setPanel: (open: boolean) => void = () => {};

function Composer({
  signals,
  surface = "arcadia",
  condensed = false,
  panelOpen = false,
}: {
  signals: ComposerSignals;
  surface?: "chat" | "arcadia";
  condensed?: boolean;
  panelOpen?: boolean;
}) {
  const [status, update] = useState("ready");
  const [panel, updatePanel] = useState(panelOpen);

  setStatus = update;
  setPanel = updatePanel;

  return (
    <div data-core-input-root="">
      <div className="contents" data-core-input-panel-slot="" />
      {panel ? (
        // The inline Options panel (CoreInput Next): the attribute, no `.core-input-options-panel`.
        <div aria-label="Composer settings" data-core-input-options-panel="" tabIndex={-1} />
      ) : null}
      <form>
        <div data-prompt-input-shell="">
          <textarea aria-label="Message" defaultValue="hello" name="message" />
          <Chip chip="search" on />
          <Chip chip="memory" on={false} />
          <button data-lesson-target="add" type="button">
            +
          </button>
          <button aria-label="Composer options" type="button">
            ...
          </button>
          <button data-lesson-target="send" type="submit">
            Send message
          </button>
        </div>
      </form>
      <ComposerLessonLayer
        anchorProbe={() => true}
        binding={surface === "arcadia" ? SHIFT_ENTER : undefined}
        blockedProbe={() => false}
        condensed={condensed}
        draftEmpty
        hasReply
        motion={FAST_MOTION}
        signals={signals}
        status={status}
        surface={surface}
        threadKey="thread-1"
        timing={FAST}
      />
    </div>
  );
}

function renderComposer(
  surface: "chat" | "arcadia" = "arcadia",
  options: { condensed?: boolean; panelOpen?: boolean } = {}
) {
  const signals = createComposerSignals();

  render(
    <OnboardingContext.Provider value={context}>
      <Composer
        condensed={options.condensed}
        panelOpen={options.panelOpen}
        signals={signals}
        surface={surface}
      />
    </OnboardingContext.Provider>
  );

  return signals;
}

const lessonTab = () => document.querySelector<HTMLElement>('[data-composer-lesson][data-state="open"]');
/**
 * Whether a lesson tab is open. Assert on this, never `expect(lessonTab())`: when that fails,
 * Bun formats the jsdom element into the error, which takes seconds. Inside `waitFor` every
 * poll before the tab changes fails that way, so a 1 s wait times out on one slow message.
 */
const lessonOpen = () => lessonTab() !== null;
const record = (id: Parameters<typeof getLessonRecord>[1]) =>
  getLessonRecord(getOnboardingSnapshot().state, id);

async function replyLands() {
  act(() => setStatus("streaming"));
  act(() => setStatus("ready"));
  await waitFor(() => expect(lessonOpen()).toBe(true));
}

const originalMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");
const originalHidden = Object.getOwnPropertyDescriptor(document, "hidden");
const originalFrame = window.requestAnimationFrame;
const originalCancel = window.cancelAnimationFrame;

beforeEach(() => {
  window.requestAnimationFrame ??= globalThis.requestAnimationFrame;
  window.cancelAnimationFrame ??= globalThis.cancelAnimationFrame;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
  // A fine pointer: keyboard lessons apply.
  window.matchMedia = ((query: string) => ({
    matches: query.includes("pointer: fine") || query.includes("hover: hover"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  connectOnboardingStore("user_lessons", {
    local: memoryStorage(),
    session: memoryStorage(),
    target: null,
  });
});

afterEach(() => {
  cleanup();
  resetLessonHostsForTests();
  resetOnboardingStoreForTests();
  if (originalMedia) Object.defineProperty(window, "matchMedia", originalMedia);
  else Reflect.deleteProperty(window, "matchMedia");
  if (originalHidden) Object.defineProperty(document, "hidden", originalHidden);
  else Reflect.deleteProperty(document, "hidden");
  window.requestAnimationFrame = originalFrame;
  window.cancelAnimationFrame = originalCancel;
});

describe("ComposerLessonLayer", () => {
  test("after a reply, search-memory cues the chips and finishes on a toggle", async () => {
    const signals = renderComposer();

    await replyLands();
    expect(lessonTab()?.dataset.composerLesson).toBe("search-memory");
    await waitFor(() => expect(document.querySelectorAll("[data-lesson-cue]").length).toBe(2));
    expect(record("search-memory").shows).toBe(1);
    expect(getOnboardingSnapshot().state.tipLog.length).toBe(1);

    act(() => signals.emit({ type: "toggle", field: "memories", on: true }));

    await waitFor(() => expect(lessonTab()?.dataset.phase).toBe("done"));
    expect(lessonTab()?.textContent).toContain("Memory on.");
    expect(document.querySelectorAll("[data-lesson-cue]").length).toBe(0);
    expect(record("search-memory").via).toBe("lesson");
    // The fact holds, then the tab leaves.
    await waitFor(() => expect(lessonOpen()).toBe(false));
  });

  test("a slip (Enter, then Backspace) teaches the send key; a key send finishes it", async () => {
    const signals = renderComposer();
    const field = screen.getByLabelText("Message");
    const send = screen.getByRole("button", { name: "Send message" });

    fireEvent.keyDown(field, { key: "Enter", code: "Enter" });
    fireEvent.keyDown(field, { key: "Backspace", code: "Backspace" });

    // The tab can render before the key listener attaches. The send cue follows that listener.
    await waitFor(() => expect(send.hasAttribute("data-lesson-cue")).toBe(true));
    expect(lessonTab()?.dataset.composerLesson).toBe("send-key");
    expect(lessonTab()?.textContent).toContain("Enter adds a line");
    expect(record("send-key").slipAt).toBeNumber();

    fireEvent.keyDown(window, { key: "Shift", shiftKey: true });
    await waitFor(() =>
      expect(lessonTab()?.querySelector("kbd[data-pressed]")?.textContent).toBe("⇧ Shift")
    );

    act(() => signals.emit({ type: "sent", via: "key", text: "hello" }));
    await waitFor(() =>
      expect(lessonTab()?.textContent).toContain("Shift+Enter sends. Enter adds a line.")
    );
    expect(lessonStatus(getOnboardingSnapshot().state, "send-key")).toBe("practising");
  });

  test("Enter followed by more typing is a wanted new line, not a slip", async () => {
    renderComposer();
    const field = screen.getByLabelText("Message");

    fireEvent.keyDown(field, { key: "Enter", code: "Enter" });
    fireEvent.keyDown(field, { key: "a", code: "KeyA" });
    await new Promise((resolve) => setTimeout(resolve, FAST_MOTION.slipPauseMs * 3));

    expect(lessonOpen()).toBe(false);
    expect(record("send-key").slipAt).toBeUndefined();
  });

  test("Enter that starts a block (a code fence, a list) is the editor's, not a slip", async () => {
    renderComposer();
    const field = screen.getByLabelText<HTMLTextAreaElement>("Message");

    for (const line of ["```ts", "- item", "1. first", "# Title"]) {
      fireEvent.change(field, { target: { value: line } });
      fireEvent.keyDown(field, { key: "Enter", code: "Enter" });
      fireEvent.keyDown(field, { key: "Backspace", code: "Backspace" });
    }
    await new Promise((resolve) => setTimeout(resolve, FAST_MOTION.slipPauseMs * 3));

    expect(lessonOpen()).toBe(false);
    expect(record("send-key").slipAt).toBeUndefined();
  });

  test("the Esc button declines a pushed lesson for good", async () => {
    renderComposer();
    await replyLands();

    fireEvent.click(screen.getByRole("button", { name: "Esc, hide this lesson" }));

    await waitFor(() => expect(lessonOpen()).toBe(false));
    expect(record("search-memory").declinedAt).toBeNumber();
  });

  test("Escape declines only from the composer; elsewhere it stays the page's", async () => {
    renderComposer();
    await replyLands();
    const outside = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });

    document.body.dispatchEvent(outside);
    expect(outside.defaultPrevented).toBe(false);
    expect(lessonOpen()).toBe(true);

    fireEvent.keyDown(screen.getByLabelText("Message"), { key: "Escape", code: "Escape" });

    await waitFor(() => expect(lessonOpen()).toBe(false));
    expect(record("search-memory").declinedAt).toBeNumber();
  });

  test("Escape inside the inline Options panel is the panel's own, not a decline", async () => {
    renderComposer("arcadia", { panelOpen: true });
    await replyLands();
    const panel = screen.getByLabelText("Composer settings");
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });

    panel.dispatchEvent(escape);
    await new Promise((resolve) => setTimeout(resolve, FAST.recheckMs * 3));

    expect(escape.defaultPrevented).toBe(false);
    expect(lessonOpen()).toBe(true);
    expect(record("search-memory").declinedAt).toBeUndefined();
  });

  test("search-memory on a compact layout opens on the chips when the inline panel is already open", async () => {
    renderComposer("arcadia", { condensed: true, panelOpen: true });

    await replyLands();
    await waitFor(() => expect(document.querySelectorAll("[data-lesson-cue]").length).toBe(2));
    expect(document.querySelector('[data-lesson-cue] [data-chip="search"]')).not.toBeNull();
  });

  test("search-memory moves from Options to the chips when the inline panel appears", async () => {
    renderComposer("arcadia", { condensed: true });

    await replyLands();
    await waitFor(() => expect(document.querySelectorAll("[data-lesson-cue]").length).toBe(1));
    expect(document.querySelector('[data-lesson-cue][aria-label="Composer options"]')).not.toBeNull();

    act(() => setPanel(true));
    await waitFor(() => expect(document.querySelectorAll("[data-lesson-cue]").length).toBe(2));
    expect(document.querySelector('[aria-label="Composer options"][data-lesson-cue]')).toBeNull();

    act(() => setPanel(false));
    await waitFor(() => expect(document.querySelectorAll("[data-lesson-cue]").length).toBe(1));
  });

  test("using a skill unprompted retires its lesson before it is ever shown", async () => {
    const signals = renderComposer();

    act(() => signals.emit({ type: "toggle", field: "webSearch", on: false }));
    await waitFor(() => expect(record("search-memory").via).toBe("observed"));

    act(() => setStatus("streaming"));
    act(() => setStatus("ready"));
    await new Promise((resolve) => setTimeout(resolve, FAST.pollMs * 10));
    expect(lessonOpen()).toBe(false);
  });

  test("Show me from the Guide runs the lesson without spending its push budget", async () => {
    renderComposer();
    render(
      <OnboardingContext.Provider value={context}>
        <GuideComposerTab onHandoff={() => {}} />
      </OnboardingContext.Provider>
    );

    const row = document.querySelector('[data-composer-lesson-row="btw"]') as HTMLElement;

    fireEvent.click(row.querySelector("button") as HTMLButtonElement);

    await waitFor(() => expect(lessonTab()?.dataset.composerLesson).toBe("btw"));
    expect(record("btw").shows).toBe(0);
    expect(getOnboardingSnapshot().state.tipLog).toEqual([]);
  });

  test("a guided run teaches each lesson in turn, with dots, then closes calmly", async () => {
    const signals = renderComposer("chat");
    const dots = () =>
      [...document.querySelectorAll<HTMLElement>(".composer-lesson-dot")].map(
        (dot) => dot.dataset.state
      );

    // Chat has no send key or /btw: the run leaves those out instead of stalling on them.
    expect(startLessonRun()).toEqual({ ok: true });
    await waitFor(() => expect(lessonTab()?.dataset.composerLesson).toBe("search-memory"));
    expect(dots()).toEqual(["current", "next"]);

    // A send mid-run doesn't end it.
    act(() => signals.emit({ type: "sent", via: "button", text: "hello" }));
    expect(lessonTab()?.dataset.composerLesson).toBe("search-memory");

    act(() => signals.emit({ type: "toggle", field: "webSearch", on: false }));
    await waitFor(() => expect(lessonTab()?.dataset.composerLesson).toBe("thread-reference"));
    expect(dots()).toEqual(["done", "current"]);
    await waitFor(() =>
      expect(document.querySelector("[data-lesson-cue]")?.getAttribute("data-lesson-target")).toBe(
        "add"
      )
    );

    act(() => signals.emit({ type: "thread-reference" }));
    await waitFor(() => expect(lessonTab()?.dataset.phase).toBe("finished"));
    expect(lessonTab()?.textContent).toContain(LESSON_RUN_DONE);
    expect(dots()).toEqual(["done", "done"]);
    // Asked for: a run never spends the push budget.
    expect(getOnboardingSnapshot().state.tipLog).toEqual([]);
    await waitFor(() => expect(lessonOpen()).toBe(false));
  });

  test("the Guide explains a lesson this composer can't run", async () => {
    renderComposer("chat");
    render(
      <OnboardingContext.Provider value={context}>
        <GuideComposerTab onHandoff={() => {}} />
      </OnboardingContext.Provider>
    );

    const row = document.querySelector('[data-composer-lesson-row="send-key"]') as HTMLElement;

    fireEvent.click(row.querySelector("button") as HTMLButtonElement);

    expect(row.textContent).toContain("This one is for Arcadia.");
    expect(lessonOpen()).toBe(false);
  });
});

describe("on a touch device", () => {
  test("nothing teaches a send key: no lesson, no trick, no setting", async () => {
    // A phone: no fine pointer, no hover. Return adds a line there; Send sends.
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    renderComposer();
    const guide = render(
      <OnboardingContext.Provider value={context}>
        <GuideComposerTab onHandoff={() => {}} />
        <SubmitKeySetting />
      </OnboardingContext.Provider>
    );

    await waitFor(() =>
      expect(document.querySelector('[data-composer-lesson-row="send-key"]') !== null).toBe(false)
    );
    expect(document.querySelector('[data-composer-lesson-row="search-memory"]')).not.toBeNull();
    expect(guide.queryByText("Pick your own send key")).toBeNull();
    expect(guide.queryByText("Arcadia send key")).toBeNull();
    // The guided run leaves the send key out too.
    expect(startLessonRun()).toEqual({ ok: true });
    await waitFor(() => expect(lessonTab()?.dataset.composerLesson).toBe("search-memory"));
  });
});

describe("lessonBlockedOutside", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    document.body.removeAttribute("data-scroll-locked");
  });

  function page(menuTrigger: "composer" | "elsewhere") {
    document.body.innerHTML = `
      <div data-core-input-root="">
        <button id="plus" aria-haspopup="menu" aria-expanded="${menuTrigger === "composer"}">+</button>
      </div>
      <button id="other" aria-haspopup="menu">More</button>
      <div role="menu" data-state="open" aria-labelledby="${menuTrigger === "composer" ? "plus" : "other"}">
        <div role="menuitem" id="sub-trigger">Reference a thread</div>
      </div>
      <div role="menu" data-state="open" aria-labelledby="sub-trigger"></div>`;
    document.body.setAttribute("data-scroll-locked", "1");

    return document.querySelector<HTMLElement>("[data-core-input-root]")!;
  }

  test("the composer's own + menu and its submenu don't block a lesson", () => {
    expect(lessonBlockedOutside(page("composer"), "hold")).toBe(false);
  });

  test("a menu from elsewhere on the page does", () => {
    expect(lessonBlockedOutside(page("elsewhere"), "hold")).toBe(true);
  });
});

describe("Aion's composer lesson", () => {
  test("the tool returns a card, not an action", async () => {
    const tool = createShowComposerLessonTool();
    const output = await tool.execute?.(
      { lesson: "btw" },
      { toolCallId: "call-1", messages: [] }
    );

    expect(output).toEqual({ kind: "composer-lesson", lessonId: "btw" });
  });

  test("the card starts the lesson only when Show me is pressed", async () => {
    renderComposer();
    render(<ComposerLessonCard output={{ kind: "composer-lesson", lessonId: "thread-reference" }} />);

    await new Promise((resolve) => setTimeout(resolve, FAST.pollMs * 4));
    expect(lessonOpen()).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Show me" }));
    await waitFor(() => expect(lessonTab()?.dataset.composerLesson).toBe("thread-reference"));
  });

  test("the card says why where the lesson can't run", () => {
    renderComposer("chat");
    render(<ComposerLessonCard output={{ kind: "composer-lesson", lessonId: "btw" }} />);

    expect(screen.queryByRole("button", { name: "Show me" })).toBeNull();
    expect(document.body.textContent).toContain("This one is for Arcadia.");
  });
});
