/**
 * Typing tips (COA-924): self-contained decisions that each own a cheap client trigger, one Jev
 * question and a UI hint, so any one can be promoted to production on its own. Pure: shared by
 * the dashboard and the route.
 */

export type InputEventKind = "insert" | "delete" | "enter" | "shift-enter" | "paste";

/** One composer input event. `at` is a client clock in ms; only gaps are ever sent. */
export type InputEvent = { kind: InputEventKind; at: number };

export type SendKey = "enter" | "shift-enter";

export type ThreadLine = { role: "user" | "assistant"; text: string };

/** What a trigger sees on a typing pause. */
export type TipContext = {
  draft: string;
  /** Newest last, at most {@link INPUT_EVENT_WINDOW}. */
  events: readonly InputEvent[];
  /** How long the user has been idle. */
  pauseMs: number;
  sendKey: SendKey;
  thread: readonly ThreadLine[];
};

export type TipAction = { id: string; label: string };

export type TipHint = {
  text: string;
  actions: readonly TipAction[];
};

export type TipModule = {
  id: TipId;
  /** Short name for the dashboard. */
  name: string;
  /**
   * False: Jev sees input events only, never the draft or thread. Decisions that can run on
   * events alone stay that way, for privacy.
   */
  needsText: boolean;
  needsThread: boolean;
  /** Ask only after the user has been idle this long. */
  pauseMs: number;
  /** After a tip shows (and is not dismissed), wait this long before it may show again. */
  cooldownMs: number;
  /**
   * The cheap client rule. Returns a variant key when Jev should be asked, null otherwise.
   * Runs on every pause, so it must stay trivial.
   */
  trigger: (ctx: TipContext) => string | null;
  /** The yes/no question Jev answers ("should this tip show now?"), per variant. */
  question: (variant: string) => { instructions: string; yes: string; no: string };
  hint: (variant: string) => TipHint;
};

export const TIP_IDS = ["send-key", "rabbit-hole", "off-topic", "struggling", "memory"] as const;
export type TipId = (typeof TIP_IDS)[number];

/** Jev sees at most this many recent input events. */
export const INPUT_EVENT_WINDOW = 20;
