/**
 * The key that sends a message from CoreInput, as a user preference.
 *
 * A binding is one chord (Shift+Enter) or a two-step sequence in Emacs style (Ctrl+X then
 * Ctrl+S). Presets cover the usual choices. A custom binding is recorded from real key presses
 * and must pass `validateSubmitSteps` before it is saved, and again whenever it is read back.
 *
 * Everything here is pure. The composer's keydown handler
 * (`components/chat/core-input/editor/submit-keys.ts`) owns the clock and the sequence timeout.
 */

import { z } from "zod";

import { describeShortcut, KEYBOARD_SHORTCUTS } from "@/lib/onboarding/keyboard-shortcuts";

export const SUBMIT_PRESETS = ["shift-enter", "enter", "mod-enter"] as const;

export type SubmitPreset = (typeof SUBMIT_PRESETS)[number];

/** Codes of the keys a chord is recorded from: letters, digits, punctuation, plus Enter. */
const CHORD_CODE = /^[A-Za-z0-9]{1,24}$/;

export const KeyChordSchema = z.object({
  /** `KeyboardEvent.code` (the physical key); "Enter" for either Enter key. Matching uses it. */
  code: z.string().regex(CHORD_CODE),
  /** `KeyboardEvent.key` when recorded: the label, and the layout's letter for reserved checks. */
  key: z.string().min(1).max(12),
  ctrl: z.boolean(),
  alt: z.boolean(),
  shift: z.boolean(),
  meta: z.boolean(),
});

export type KeyChord = z.infer<typeof KeyChordSchema>;

/** A step of an active binding. `mod` (presets only) accepts Ctrl or ⌘, whichever is held. */
export type SubmitStep = KeyChord & { mod?: boolean };

/** The binding a composer runs. */
export type SubmitBinding = {
  id: SubmitPreset | "custom";
  steps: readonly [SubmitStep] | readonly [SubmitStep, SubmitStep];
  /** False when nothing valid is saved and the surface's default applies. */
  userSet: boolean;
};

/** The minimal keyboard event the binding reads: a DOM `KeyboardEvent` or React's wrapper. */
export type SubmitKeyEvent = {
  key: string;
  code?: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  keyCode?: number;
};

const ENTER: KeyChord = {
  code: "Enter",
  key: "Enter",
  ctrl: false,
  alt: false,
  shift: false,
  meta: false,
};

const PRESET_STEPS: Record<SubmitPreset, SubmitStep> = {
  "shift-enter": { ...ENTER, shift: true },
  enter: ENTER,
  "mod-enter": { ...ENTER, mod: true },
};

// --- Event parsing -------------------------------------------------------------------------

/** Keys that only modify another key; pressing one on its own never counts as a step. */
const MODIFIER_KEYS = new Set([
  "Control",
  "Shift",
  "Alt",
  "AltGraph",
  "Meta",
  "OS",
  "Super",
  "Hyper",
  "Fn",
  "FnLock",
  "CapsLock",
  "NumLock",
  "ScrollLock",
]);

/** An input method is composing text (CJK, dictation, dead keys): never act on its keys. */
export function isImeComposing(event: Pick<SubmitKeyEvent, "isComposing" | "keyCode">): boolean {
  return Boolean(event.isComposing) || event.keyCode === 229;
}

/** Physical key code, falling back to one derived from `key` when an event carries none. */
function eventCode(event: SubmitKeyEvent): string {
  if (event.key === "Enter") return "Enter";
  if (event.code) return event.code;
  if (/^[a-z]$/i.test(event.key)) return `Key${event.key.toUpperCase()}`;
  if (/^[0-9]$/.test(event.key)) return `Digit${event.key}`;

  return event.key;
}

/** The chord a keydown represents, or null for a modifier pressed on its own. */
export function chordFromEvent(event: SubmitKeyEvent): KeyChord | null {
  if (MODIFIER_KEYS.has(event.key)) return null;
  const code = eventCode(event);

  if (!CHORD_CODE.test(code)) return null;

  return {
    code,
    key: (event.key.length === 1 ? event.key.toLowerCase() : event.key).slice(0, 12),
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
    meta: event.metaKey,
  };
}

export function stepMatches(step: SubmitStep, chord: KeyChord): boolean {
  if (step.code !== chord.code) return false;
  if (step.mod) return (chord.ctrl || chord.meta) && !chord.alt && !chord.shift;

  return (
    step.ctrl === chord.ctrl &&
    step.alt === chord.alt &&
    step.shift === chord.shift &&
    step.meta === chord.meta
  );
}

// --- Validation ----------------------------------------------------------------------------

const PUNCTUATION_LABELS: Record<string, string> = {
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
  Comma: ",",
  Period: ".",
  Slash: "/",
  IntlBackslash: "\\",
};

/** Keys that move the caret or edit text, so they can never send. */
const EDITING_CODES = new Set([
  "Space",
  "Backspace",
  "Delete",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Insert",
]);

type KeyKind = "enter" | "printable" | "focus" | "editing" | "other";

function keyKind(code: string): KeyKind {
  if (code === "Enter" || code === "NumpadEnter") return "enter";
  if (/^Key[A-Z]$/.test(code) || /^Digit[0-9]$/.test(code) || code in PUNCTUATION_LABELS) {
    return "printable";
  }
  if (code === "Tab" || code === "Escape") return "focus";
  if (EDITING_CODES.has(code)) return "editing";

  return "other";
}

/** Letters this chord could mean: the physical key's and the keyboard layout's. */
function chordLetters(chord: KeyChord): Set<string> {
  const letters = new Set<string>();
  const physical = /^Key([A-Z])$/.exec(chord.code)?.[1];

  if (physical) letters.add(physical);
  if (/^[a-z]$/i.test(chord.key)) letters.add(chord.key.toUpperCase());

  return letters;
}

/** Ctrl/⌘ + letter combos the browser or OS keeps; a page usually never even sees them. */
const RESERVED_WITH_CTRL_OR_CMD: Record<string, string> = {
  W: "closes the tab",
  Q: "quits the browser",
  T: "opens a new tab",
  N: "opens a new window",
  R: "reloads the page",
  L: "jumps to the address bar",
};

/** macOS keeps these for every app. */
const RESERVED_WITH_CMD: Record<string, string> = {
  H: "hides the app",
  M: "minimizes the window",
};

/** Editing shortcuts too common to give up as a whole send key (fine inside a sequence). */
const ESSENTIAL_EDITING: Record<string, string> = {
  A: "Select all",
  C: "Copy",
  V: "Paste",
  X: "Cut",
  Y: "Redo",
  Z: "Undo",
};

export type SubmitValidation =
  | { ok: true; warnings: string[] }
  | { ok: false; step: number; reason: string };

type Platform = { apple: boolean };

function hasAppShortcut(chord: KeyChord): string | null {
  for (const shortcut of KEYBOARD_SHORTCUTS) {
    const key = shortcut.keys.at(-1);
    const modifiers = shortcut.keys.slice(0, -1);

    if (!key || key === "Enter" || modifiers.length === 0) continue;
    const sameKey =
      chordLetters(chord).has(key.toUpperCase()) ||
      chord.key === key.toLowerCase() ||
      PUNCTUATION_LABELS[chord.code] === key;

    if (!sameKey) continue;
    const held = modifiers.every((token) =>
      token === "mod"
        ? chord.ctrl || chord.meta
        : token === "ctrl"
          ? chord.ctrl
          : token === "alt"
            ? chord.alt
            : token === "shift"
              ? chord.shift
              : false
    );

    if (held) return shortcut.label;
  }

  return null;
}

/**
 * Whether a recorded binding is safe to save. Rejects anything that would fire while someone
 * types, keys the browser or OS keeps, the app's own shortcuts, and keys that move focus.
 * `platform` only changes how keys are named in the messages.
 */
export function validateSubmitSteps(
  steps: readonly KeyChord[],
  platform: Platform = { apple: false }
): SubmitValidation {
  if (steps.length < 1 || steps.length > 2) {
    return { ok: false, step: 0, reason: "Record one key combination, or two in a row." };
  }
  const warnings: string[] = [];
  const sequence = steps.length === 2;

  for (const [index, chord] of steps.entries()) {
    const label = formatChord(chord, platform.apple);
    const kind = keyKind(chord.code);
    const fail = (reason: string): SubmitValidation => ({ ok: false, step: index, reason });

    if (kind === "focus") {
      return fail("Tab and Esc move focus and close things, so they can't send.");
    }
    if (kind === "editing") return fail(`${label} moves or edits text, so it can't send.`);
    if (kind === "other") return fail("Use Enter, a letter, a number or a punctuation key.");

    const commandKey = chord.ctrl || chord.meta;

    if (kind === "enter") {
      if (sequence && index === 0 && !commandKey) {
        return fail(
          `A sequence has to start with ${modName(platform.apple)}, so Enter still adds a line.`
        );
      }
      continue;
    }

    // A letter, digit or punctuation key.
    if (!commandKey) {
      if (chord.alt) {
        return fail(
          `${label} types a character on a Mac and on many keyboard layouts. Hold ${modName(platform.apple)} instead.`
        );
      }

      return fail(
        `${label} would send while you type. Hold ${modName(platform.apple)} with it, for example ${exampleSequence(platform.apple)}.`
      );
    }
    if (chord.ctrl && chord.alt && !chord.meta) {
      return fail(
        `${label} types a character on many keyboards (AltGr). Use ${modName(platform.apple)} without Alt.`
      );
    }
    for (const letter of chordLetters(chord)) {
      const browser = RESERVED_WITH_CTRL_OR_CMD[letter];

      if (browser) return fail(`${label} ${browser}, so the browser keeps it.`);
      const system = chord.meta ? RESERVED_WITH_CMD[letter] : undefined;

      if (system) return fail(`${label} ${system} on a Mac, so the system keeps it.`);
    }
    const appShortcut = hasAppShortcut(chord);

    if (appShortcut) return fail(`Organic already uses ${label} for “${appShortcut}”.`);
    for (const letter of chordLetters(chord)) {
      const editing = ESSENTIAL_EDITING[letter];

      if (!editing) continue;
      if (!sequence) {
        return fail(
          `${label} is ${editing}; as the whole send key it would send by accident. Use it in a two-step sequence, or pick another key.`
        );
      }
      // Only the platform's own editing modifier shadows the command (⌘ on a Mac, Ctrl elsewhere).
      if (platform.apple ? chord.meta : chord.ctrl) {
        warnings.push(`In the composer, ${label} starts your send sequence instead of ${editing}.`);
      }
    }
  }

  return { ok: true, warnings };
}

function modName(apple: boolean): string {
  return apple ? "⌘ or ⌃" : "Ctrl";
}

function exampleSequence(apple: boolean): string {
  return apple ? "⌃X then ⌃S" : "Ctrl+X then Ctrl+S";
}

// --- Storage -------------------------------------------------------------------------------

/** The saved preference. A custom binding is validated again whenever it is read. */
export const StoredSubmitBindingSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("preset"), preset: z.enum(SUBMIT_PRESETS) }),
    z.object({ kind: z.literal("custom"), steps: z.array(KeyChordSchema).min(1).max(2) }),
  ])
  .refine((stored) => stored.kind === "preset" || validateSubmitSteps(stored.steps).ok, {
    message: "Unsafe send key",
  });

export type StoredSubmitBinding = z.infer<typeof StoredSubmitBindingSchema>;

/** Arcadia's default: Enter adds a line, Shift+Enter sends. */
export const ARCADIA_DEFAULT_SUBMIT_BINDING: StoredSubmitBinding = {
  kind: "preset",
  preset: "shift-enter",
};

/** The binding to run: the saved one when it is still valid, otherwise `fallback`. */
export function resolveSubmitBinding(
  stored: unknown,
  fallback: StoredSubmitBinding = ARCADIA_DEFAULT_SUBMIT_BINDING
): SubmitBinding {
  const parsed = StoredSubmitBindingSchema.safeParse(stored);
  const userSet = stored !== undefined && parsed.success;
  const binding = parsed.success ? parsed.data : fallback;

  if (binding.kind === "preset") {
    return { id: binding.preset, steps: [PRESET_STEPS[binding.preset]], userSet };
  }
  const [first, second] = binding.steps;

  return {
    id: "custom",
    steps: second ? [first!, second] : [first!],
    userSet,
  };
}

/** True when plain Enter sends, so the keyboard's Enter key can say "send". */
export function plainEnterSends(binding: SubmitBinding): boolean {
  return binding.steps.length === 1 && stepMatches(binding.steps[0], ENTER);
}

// --- Matching a key press ------------------------------------------------------------------

/** After a sequence's first step: when it was pressed, or null when nothing is waiting. */
export type PendingSequence = { since: number } | null;

export type SubmitKeyResult =
  /** Not part of the binding: leave the key alone. */
  | { action: "pass"; pending: PendingSequence }
  /** Part of the binding but not the last step (or a held key repeating): swallow it. */
  | { action: "hold"; pending: PendingSequence }
  | { action: "submit"; pending: null };

export type ReadSubmitKeyOptions = {
  now: number;
  /** How long a sequence's first step stays armed. */
  timeoutMs: number;
  /** The caret is in a code block, where plain Enter always adds a line. */
  inCode?: boolean;
};

/**
 * What a keydown means for the binding. Only keys that belong to the binding are ever held or
 * sent; everything else passes through untouched.
 */
export function readSubmitKey(
  binding: SubmitBinding,
  pending: PendingSequence,
  event: SubmitKeyEvent,
  { now, timeoutMs, inCode = false }: ReadSubmitKeyOptions
): SubmitKeyResult {
  if (isImeComposing(event)) return { action: "pass", pending: null };
  const chord = chordFromEvent(event);

  // A modifier on its own: the sequence keeps waiting (Ctrl released and pressed again).
  if (!chord) return { action: "pass", pending };
  if (inCode && stepMatches(ENTER, chord)) return { action: "pass", pending };
  const live = pending && now - pending.since <= timeoutMs ? pending : null;
  const [first, second] = binding.steps;

  // A held key repeats: swallow it if it is the binding's, but never let it advance a step.
  if (event.repeat) {
    const ours = binding.steps.some((step) => stepMatches(step, chord));

    return ours ? { action: "hold", pending: live } : { action: "pass", pending: live };
  }
  if (live && second && stepMatches(second, chord)) return { action: "submit", pending: null };
  if (stepMatches(first, chord)) {
    return second
      ? { action: "hold", pending: { since: now } }
      : { action: "submit", pending: null };
  }

  return { action: "pass", pending: null };
}

// --- Labels --------------------------------------------------------------------------------

const APPLE_MODIFIERS = { ctrl: "⌃", alt: "⌥", shift: "⇧", meta: "⌘" } as const;
const OTHER_MODIFIERS = { ctrl: "Ctrl", alt: "Alt", shift: "Shift", meta: "Meta" } as const;

function keyLabel(chord: KeyChord): string {
  if (chord.code === "Enter") return "Enter";
  if (chord.key.length === 1) return chord.key.toUpperCase();

  return (
    /^Key([A-Z])$/.exec(chord.code)?.[1] ??
    /^Digit([0-9])$/.exec(chord.code)?.[1] ??
    PUNCTUATION_LABELS[chord.code] ??
    chord.code
  );
}

/** The keys of one step as tokens, modifiers first: ["⌃", "X"] or ["Ctrl", "X"]. */
export function chordTokens(step: SubmitStep, apple: boolean): string[] {
  const names = apple ? APPLE_MODIFIERS : OTHER_MODIFIERS;
  const tokens: string[] = [];

  if (step.mod) tokens.push(apple ? names.meta : names.ctrl);
  else {
    if (step.ctrl) tokens.push(names.ctrl);
    if (step.alt) tokens.push(names.alt);
    if (step.shift) tokens.push(names.shift);
    if (step.meta) tokens.push(names.meta);
  }
  tokens.push(keyLabel(step));

  return tokens;
}

/** "⇧Enter" on a Mac, "Shift+Enter" elsewhere. */
export function formatChord(step: SubmitStep, apple: boolean): string {
  return chordTokens(step, apple).join(apple ? "" : "+");
}

/** "Shift+Enter", or "Ctrl+X then Ctrl+S" for a sequence. */
export function formatSubmitBinding(
  binding: { steps: readonly SubmitStep[] },
  apple: boolean
): string {
  return binding.steps.map((step) => formatChord(step, apple)).join(" then ");
}

/** Spoken form for screen readers: "Command Enter", or "Control X then Control S". */
export function describeSubmitBinding(
  binding: { steps: readonly SubmitStep[] },
  apple: boolean
): string {
  return binding.steps
    .map((step) => {
      const keys = [
        step.mod && "mod",
        step.ctrl && "ctrl",
        step.alt && "alt",
        step.shift && "shift",
        step.meta && (apple ? "mod" : "Meta"),
        keyLabel(step),
      ].filter((key): key is string => Boolean(key));

      return describeShortcut(keys, apple);
    })
    .join(" then ");
}

/**
 * `aria-keyshortcuts` for the send button. The attribute has no notion of a sequence (spaces
 * separate alternatives), so a two-step binding has none.
 */
export function ariaKeyShortcuts(binding: SubmitBinding): string | undefined {
  if (binding.steps.length !== 1) return undefined;
  const [step] = binding.steps;
  const key = keyLabel(step);

  if (step.mod) return `Meta+${key} Control+${key}`;
  const parts = [
    step.ctrl && "Control",
    step.alt && "Alt",
    step.shift && "Shift",
    step.meta && "Meta",
    key,
  ].filter(Boolean);

  return parts.join("+");
}
