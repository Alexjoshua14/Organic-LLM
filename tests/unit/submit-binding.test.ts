import { afterEach, describe, expect, test } from "bun:test";

import { ensureDom } from "../helpers/render";

import {
  ARCADIA_DEFAULT_SUBMIT_BINDING,
  ariaKeyShortcuts,
  chordFromEvent,
  formatSubmitBinding,
  isImeComposing,
  plainEnterSends,
  readSubmitKey,
  resolveSubmitBinding,
  StoredSubmitBindingSchema,
  validateSubmitSteps,
  type KeyChord,
  type PendingSequence,
  type SubmitBinding,
  type SubmitKeyEvent,
} from "@/lib/core-input/submit-binding";
import { UserSettingsSchema } from "@/lib/schemas/userSettings";

ensureDom();

const TIMEOUT = 1500;

function key(
  value: string,
  modifiers: Partial<Pick<SubmitKeyEvent, "ctrlKey" | "altKey" | "shiftKey" | "metaKey">> = {},
  extra: Partial<SubmitKeyEvent> = {}
): SubmitKeyEvent {
  const code =
    value === "Enter"
      ? "Enter"
      : /^[a-z]$/i.test(value)
        ? `Key${value.toUpperCase()}`
        : /^[0-9]$/.test(value)
          ? `Digit${value}`
          : value;

  return {
    key: value,
    code,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...modifiers,
    ...extra,
  };
}

function chord(
  value: string,
  modifiers: Partial<Pick<SubmitKeyEvent, "ctrlKey" | "altKey" | "shiftKey" | "metaKey">> = {}
): KeyChord {
  const parsed = chordFromEvent(key(value, modifiers));

  if (!parsed) throw new Error(`no chord for ${value}`);

  return parsed;
}

const ctrlX = chord("x", { ctrlKey: true });
const ctrlS = chord("s", { ctrlKey: true });

/** A custom binding; throws rather than silently falling back to the default. */
function custom(...steps: KeyChord[]): SubmitBinding {
  const binding = resolveSubmitBinding({ kind: "custom", steps });

  if (!binding.userSet) throw new Error("test binding failed validation");

  return binding;
}

describe("chordFromEvent (parser)", () => {
  test("records the physical key, the layout's key and every modifier", () => {
    expect(chordFromEvent(key("x", { ctrlKey: true }))).toEqual({
      code: "KeyX",
      key: "x",
      ctrl: true,
      alt: false,
      shift: false,
      meta: false,
    });
  });

  test("a modifier pressed on its own is not a chord", () => {
    for (const modifier of ["Control", "Shift", "Alt", "Meta", "AltGraph", "CapsLock"]) {
      expect(chordFromEvent(key(modifier, {}, { code: `${modifier}Left` }))).toBeNull();
    }
  });

  test("both Enter keys read as Enter", () => {
    expect(chordFromEvent(key("Enter", {}, { code: "NumpadEnter" }))?.code).toBe("Enter");
  });

  test("derives a code when the event carries none", () => {
    expect(chordFromEvent(key("k", { metaKey: true }, { code: "" }))?.code).toBe("KeyK");
    expect(chordFromEvent(key("7", { ctrlKey: true }, { code: "" }))?.code).toBe("Digit7");
  });

  test("lowercases a shifted letter so labels and checks agree", () => {
    expect(chordFromEvent(key("S", { ctrlKey: true, shiftKey: true }))?.key).toBe("s");
  });
});

describe("stored bindings (Zod)", () => {
  test("accepts presets and a valid custom binding", () => {
    expect(StoredSubmitBindingSchema.safeParse({ kind: "preset", preset: "enter" }).success).toBe(
      true
    );
    expect(
      StoredSubmitBindingSchema.safeParse({ kind: "custom", steps: [ctrlX, ctrlS] }).success
    ).toBe(true);
  });

  test("rejects malformed and unsafe values", () => {
    const bad = [
      null,
      "shift-enter",
      { kind: "preset", preset: "space" },
      { kind: "custom", steps: [] },
      { kind: "custom", steps: [ctrlX, ctrlS, ctrlX] },
      { kind: "custom", steps: [{ ...ctrlX, code: "<script>" }] },
      { kind: "custom", steps: [{ ...ctrlX, ctrl: "yes" }] },
      // Valid shape, unsafe binding: a plain letter.
      { kind: "custom", steps: [chord("x")] },
    ];

    for (const value of bad) {
      expect(StoredSubmitBindingSchema.safeParse(value).success).toBe(false);
    }
  });

  test("a missing or invalid value falls back to Arcadia's default", () => {
    for (const stored of [undefined, { kind: "custom", steps: [chord("s")] }, 42]) {
      const binding = resolveSubmitBinding(stored);

      expect(binding.id).toBe("shift-enter");
      expect(binding.userSet).toBe(false);
    }
    expect(resolveSubmitBinding({ kind: "preset", preset: "enter" }).userSet).toBe(true);
    expect(ARCADIA_DEFAULT_SUBMIT_BINDING).toEqual({ kind: "preset", preset: "shift-enter" });
  });

  test("a corrupted send key leaves the other settings intact", () => {
    const parsed = UserSettingsSchema.parse({
      coalescenceMode: true,
      fontId: "inter",
      submitBinding: { kind: "custom", steps: [chord("x")] },
    });

    expect(parsed.submitBinding).toBeUndefined();
    expect(parsed.coalescenceMode).toBe(true);
    expect(parsed.fontId).toBe("inter");
  });
});

describe("getSettings with a corrupted send key", () => {
  const { getSettings, USER_SETTINGS_STORAGE_KEY } = globalThis.__realUserSettings;

  afterEach(() => localStorage.removeItem(USER_SETTINGS_STORAGE_KEY));

  test("keeps every other saved setting", () => {
    localStorage.setItem(
      USER_SETTINGS_STORAGE_KEY,
      JSON.stringify({ lightweightMode: true, submitBinding: { kind: "preset", preset: "tab" } })
    );

    const settings = getSettings();

    expect(settings.lightweightMode).toBe(true);
    expect(settings.submitBinding).toBeUndefined();
  });
});

describe("validateSubmitSteps", () => {
  const rejected = (steps: KeyChord[]) => {
    const result = validateSubmitSteps(steps);

    if (result.ok) throw new Error("expected a rejection");

    return result.reason;
  };

  test("accepts Enter-based keys and Ctrl/⌘ chords", () => {
    for (const steps of [
      [chord("Enter")],
      [chord("Enter", { shiftKey: true })],
      [chord("Enter", { ctrlKey: true })],
      [chord("Enter", { altKey: true })],
      [chord("j", { metaKey: true })],
      [chord("Slash", { ctrlKey: true })],
      [ctrlX, ctrlS],
      [ctrlX, chord("Enter")],
    ]) {
      expect(validateSubmitSteps(steps).ok).toBe(true);
    }
  });

  test("rejects anything that would fire while you type, and says why", () => {
    expect(rejected([chord("x")])).toContain("would send while you type");
    expect(rejected([chord("x", { shiftKey: true })])).toContain("would send while you type");
    expect(rejected([chord("7")])).toContain("would send while you type");
    // The owner's literal "x+s then x+c" example: plain letters, so it fires while typing.
    expect(rejected([chord("s"), chord("c")])).toContain("Ctrl+X then Ctrl+S");
    // Step two is checked on its own too.
    expect(rejected([ctrlX, chord("s")])).toContain("would send while you type");
    // Option/Alt letters type characters on a Mac; Ctrl+Alt is AltGr on many layouts.
    expect(rejected([chord("s", { altKey: true })])).toContain("types a character");
    expect(rejected([chord("s", { ctrlKey: true, altKey: true })])).toContain("AltGr");
  });

  test("rejects keys that move focus or edit text", () => {
    expect(rejected([chord("Tab", { ctrlKey: true })])).toContain("Tab and Esc");
    expect(rejected([chord("Escape", { metaKey: true })])).toContain("Tab and Esc");
    expect(rejected([chord("ArrowUp", { ctrlKey: true })])).toContain("moves or edits text");
    expect(rejected([chord("Backspace", { metaKey: true })])).toContain("moves or edits text");
    expect(rejected([chord("F5", { ctrlKey: true })])).toContain("Use Enter, a letter");
  });

  test("rejects browser- and OS-reserved combos", () => {
    for (const letter of ["w", "q", "t", "n", "r", "l"]) {
      expect(rejected([chord(letter, { ctrlKey: true })])).toContain("browser keeps it");
      expect(rejected([chord(letter, { metaKey: true, shiftKey: true })])).toContain(
        "browser keeps it"
      );
    }
    expect(rejected([chord("h", { metaKey: true })])).toContain("system keeps it");
    expect(rejected([chord("m", { metaKey: true })])).toContain("system keeps it");
  });

  test("checks the layout's letter as well as the physical key", () => {
    // AZERTY: the key printed "W" sits where QWERTY has Z.
    const azertyW: KeyChord = { ...chord("z", { ctrlKey: true }), key: "w" };

    expect(rejected([azertyW])).toContain("browser keeps it");
  });

  test("rejects the app's own shortcuts", () => {
    expect(rejected([chord("k", { metaKey: true })])).toContain("Jump to an idea");
    expect(rejected([chord("b", { ctrlKey: true })])).toContain("sidebar");
    expect(rejected([chord("Period", { metaKey: true })])).toContain("thread settings");
  });

  test("keeps copy, paste and undo out of a single-key binding, but warns inside a sequence", () => {
    expect(rejected([chord("v", { ctrlKey: true })])).toContain("Paste");
    expect(rejected([chord("z", { metaKey: true })])).toContain("Undo");

    const sequence = validateSubmitSteps([ctrlX, ctrlS]);

    expect(sequence).toEqual({
      ok: true,
      warnings: ["In the composer, Ctrl+X starts your send sequence instead of Cut."],
    });
    // On a Mac Ctrl+X isn't Cut, so there is nothing to warn about.
    const onMac = validateSubmitSteps([ctrlX, ctrlS], { apple: true });

    expect(onMac).toEqual({ ok: true, warnings: [] });
  });

  test("a sequence can't start with Enter, so Enter still adds a line", () => {
    expect(rejected([chord("Enter"), ctrlS])).toContain("has to start with");
    expect(rejected([chord("Enter", { shiftKey: true }), ctrlS])).toContain("has to start with");
  });
});

describe("isImeComposing (IME guard)", () => {
  test("composition and the 229 keyCode both count", () => {
    expect(isImeComposing({ isComposing: true })).toBe(true);
    expect(isImeComposing({ keyCode: 229 })).toBe(true);
    expect(isImeComposing({ isComposing: false, keyCode: 13 })).toBe(false);
  });

  test("never sends while an input method is composing", () => {
    const shiftEnter = resolveSubmitBinding(undefined);

    for (const extra of [{ isComposing: true }, { keyCode: 229 }]) {
      const result = readSubmitKey(shiftEnter, null, key("Enter", { shiftKey: true }, extra), {
        now: 0,
        timeoutMs: TIMEOUT,
      });

      expect(result.action).toBe("pass");
    }
  });
});

describe("readSubmitKey", () => {
  const read = (
    binding: SubmitBinding,
    pending: PendingSequence,
    event: SubmitKeyEvent,
    now = 0,
    inCode = false
  ) => readSubmitKey(binding, pending, event, { now, timeoutMs: TIMEOUT, inCode });

  test("Shift+Enter sends; Enter and other keys pass through untouched", () => {
    const binding = resolveSubmitBinding(undefined);

    expect(read(binding, null, key("Enter", { shiftKey: true })).action).toBe("submit");
    expect(read(binding, null, key("Enter")).action).toBe("pass");
    expect(read(binding, null, key("Enter", { ctrlKey: true })).action).toBe("pass");
    expect(read(binding, null, key("a")).action).toBe("pass");
    expect(plainEnterSends(binding)).toBe(false);
  });

  test("Cmd/Ctrl+Enter accepts either modifier", () => {
    const binding = resolveSubmitBinding({ kind: "preset", preset: "mod-enter" });

    expect(read(binding, null, key("Enter", { metaKey: true })).action).toBe("submit");
    expect(read(binding, null, key("Enter", { ctrlKey: true })).action).toBe("submit");
    expect(read(binding, null, key("Enter", { ctrlKey: true, shiftKey: true })).action).toBe(
      "pass"
    );
  });

  test("plain Enter never sends from inside a code block", () => {
    const binding = resolveSubmitBinding({ kind: "preset", preset: "enter" });

    expect(plainEnterSends(binding)).toBe(true);
    expect(read(binding, null, key("Enter"), 0, true).action).toBe("pass");
    expect(read(binding, null, key("Enter"), 0, false).action).toBe("submit");
    // A modified binding still sends from code.
    expect(
      read(resolveSubmitBinding(undefined), null, key("Enter", { shiftKey: true }), 0, true).action
    ).toBe("submit");
  });

  test("a sequence holds its first step, then sends on the second", () => {
    const binding = custom(ctrlX, ctrlS);
    const first = read(binding, null, key("x", { ctrlKey: true }), 1000);

    expect(first).toEqual({ action: "hold", pending: { since: 1000 } });
    expect(read(binding, first.pending, key("s", { ctrlKey: true }), 1800).action).toBe("submit");
  });

  test("the second step times out", () => {
    const binding = custom(ctrlX, ctrlS);
    const first = read(binding, null, key("x", { ctrlKey: true }), 1000);
    const second = key("s", { ctrlKey: true });

    expect(read(binding, first.pending, second, 1000 + TIMEOUT).action).toBe("submit");
    expect(read(binding, first.pending, second, 1000 + TIMEOUT + 1)).toEqual({
      action: "pass",
      pending: null,
    });
  });

  test("a different key cancels the sequence and passes through", () => {
    const binding = custom(ctrlX, ctrlS);
    const first = read(binding, null, key("x", { ctrlKey: true }));

    expect(read(binding, first.pending, key("a"))).toEqual({ action: "pass", pending: null });
    // Pressing the first step again re-arms it.
    expect(read(binding, first.pending, key("x", { ctrlKey: true }), 500)).toEqual({
      action: "hold",
      pending: { since: 500 },
    });
  });

  test("a modifier pressed between the steps keeps the sequence waiting", () => {
    const binding = custom(ctrlX, ctrlS);
    const first = read(binding, null, key("x", { ctrlKey: true }));
    const ctrlAlone = key("Control", { ctrlKey: true }, { code: "ControlLeft" });
    const between = read(binding, first.pending, ctrlAlone);

    expect(between).toEqual({ action: "pass", pending: first.pending });
    expect(read(binding, between.pending, key("s", { ctrlKey: true }), 100).action).toBe("submit");
  });

  test("a held key repeating never advances the sequence", () => {
    const binding = custom(ctrlX, ctrlX);
    const first = read(binding, null, key("x", { ctrlKey: true }));
    const repeat = read(binding, first.pending, key("x", { ctrlKey: true }, { repeat: true }), 50);

    expect(repeat).toEqual({ action: "hold", pending: first.pending });
    expect(read(binding, repeat.pending, key("x", { ctrlKey: true }), 100).action).toBe("submit");
    // Someone else's key repeating is left alone.
    expect(read(binding, null, key("a", {}, { repeat: true })).action).toBe("pass");
  });
});

describe("labels", () => {
  test("names presets and sequences per platform", () => {
    expect(formatSubmitBinding(resolveSubmitBinding(undefined), false)).toBe("Shift+Enter");
    expect(formatSubmitBinding(resolveSubmitBinding(undefined), true)).toBe("⇧Enter");
    expect(
      formatSubmitBinding(resolveSubmitBinding({ kind: "preset", preset: "mod-enter" }), true)
    ).toBe("⌘Enter");
    expect(formatSubmitBinding(custom(ctrlX, ctrlS), false)).toBe("Ctrl+X then Ctrl+S");
    expect(formatSubmitBinding(custom(ctrlX, ctrlS), true)).toBe("⌃X then ⌃S");
  });

  test("aria-keyshortcuts covers single keys only", () => {
    expect(ariaKeyShortcuts(resolveSubmitBinding(undefined))).toBe("Shift+Enter");
    expect(ariaKeyShortcuts(resolveSubmitBinding({ kind: "preset", preset: "mod-enter" }))).toBe(
      "Meta+Enter Control+Enter"
    );
    expect(ariaKeyShortcuts(custom(ctrlX, ctrlS))).toBeUndefined();
  });
});
