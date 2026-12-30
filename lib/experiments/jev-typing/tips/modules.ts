/**
 * The five typing tips in the first scope of COA-924 (numbers follow the owner's list; #2,
 * guessing intent to warm tools early, is deferred). Each module is self-contained: trigger,
 * Jev question, hint.
 */

import type { InputEvent, TipId, TipModule } from "./types";

/** Pause the owner asked for before any call: about 600–800 ms of no typing. */
export const TYPING_PAUSE_MS = 700;
/** "A long pause" for the struggling tip. */
export const LONG_PAUSE_MS = 2_500;

const STOPWORDS = new Set(
  "about after again also because been before being could does doing from have having here into just like make more most much only other over really should some such than that their them then there these they this those through very want what when where which while will with would your".split(
    " "
  )
);

/** Content words of four letters or more, lowercased. */
export function contentWords(text: string): Set<string> {
  return new Set(
    (text.toLowerCase().match(/[a-z][a-z'-]{3,}/g) ?? [])
      .map((word) => word.replace(/'s$/, ""))
      .filter((word) => !STOPWORDS.has(word))
  );
}

/** Runs of at least `min` consecutive deletes. */
export function deleteBursts(events: readonly InputEvent[], min = 3): number {
  let bursts = 0;
  let run = 0;

  for (const event of events) {
    if (event.kind === "delete") {
      run += 1;
      if (run === min) bursts += 1;
    } else {
      run = 0;
    }
  }

  return bursts;
}

const sendKey: TipModule = {
  id: "send-key",
  name: "Send key",
  needsText: false,
  needsThread: false,
  pauseMs: TYPING_PAUSE_MS,
  cooldownMs: 60_000,
  trigger: (ctx) => {
    if (ctx.sendKey !== "shift-enter") return null;

    const recentEnters = ctx.events.slice(-8).filter((e) => e.kind === "enter").length;
    const lines = ctx.draft.split("\n").filter((line) => line.trim()).length;

    return recentEnters >= 2 && lines <= 1 ? "default" : null;
  },
  question: () => ({
    instructions:
      "The composer sends with Shift+Enter; plain Enter adds a new line. From these input events, did the user press plain Enter repeatedly at the end of a short draft and then stop, as if expecting Enter to send?",
    yes: "Repeated Enter then a pause: likely trying to send",
    no: "Enter used deliberately for line breaks while writing",
  }),
  hint: () => ({
    text: "Shift + Enter sends",
    actions: [{ id: "use-enter", label: "Use Enter" }],
  }),
};

const OPEN_ENDED =
  /^\s*(why|how (does|do|did|come|would|could|might)|what (if|would|makes|is it like)|i wonder|explore|tell me (about|everything)|what's the (story|history))\b/i;

const rabbitHole: TipModule = {
  id: "rabbit-hole",
  name: "Rabbit Hole",
  needsText: true,
  needsThread: false,
  pauseMs: TYPING_PAUSE_MS,
  cooldownMs: 90_000,
  trigger: (ctx) => {
    const draft = ctx.draft.trim();

    if (draft.length < 24) return null;

    return OPEN_ENDED.test(draft) || /\?\s*$/.test(draft) ? "default" : null;
  },
  question: () => ({
    instructions:
      "Is this draft an open-ended, exploratory question that would reward branching research across sources, rather than a task, a quick fact, or a request about the user's own work?",
    yes: "Open-ended and exploratory",
    no: "A task, a quick fact, or personal work",
  }),
  hint: () => ({
    text: "Explore as a Rabbit Hole",
    actions: [{ id: "explore", label: "Explore" }],
  }),
};

/** Under this share of the draft's content words appearing in the thread, ask Jev. */
const OFF_TOPIC_OVERLAP = 0.15;

const offTopic: TipModule = {
  id: "off-topic",
  name: "Off-topic",
  needsText: true,
  needsThread: true,
  pauseMs: 800,
  cooldownMs: 120_000,
  trigger: (ctx) => {
    if (!ctx.thread.length || ctx.draft.trim().length < 30) return null;

    const draftWords = contentWords(ctx.draft);

    if (draftWords.size < 4) return null;

    const threadWords = contentWords(ctx.thread.map((line) => line.text).join(" "));
    const shared = [...draftWords].filter((word) => threadWords.has(word)).length;

    return shared / draftWords.size < OFF_TOPIC_OVERLAP ? "default" : null;
  },
  question: () => ({
    instructions:
      "Is the draft about a different subject from the current thread, so it would be better as a new thread or a branch than as the next message here?",
    yes: "A different subject",
    no: "Continues or relates to the thread",
  }),
  hint: () => ({
    text: "Different topic",
    actions: [
      { id: "new-thread", label: "New thread" },
      { id: "branch", label: "Branch" },
    ],
  }),
};

const struggling: TipModule = {
  id: "struggling",
  name: "Struggling",
  needsText: false,
  needsThread: false,
  pauseMs: LONG_PAUSE_MS,
  cooldownMs: 120_000,
  trigger: (ctx) => {
    const inserts = ctx.events.filter((e) => e.kind === "insert").length;

    return deleteBursts(ctx.events) >= 2 && inserts >= 3 ? "default" : null;
  },
  question: () => ({
    instructions:
      "From these input events alone, does the user look stuck phrasing their message: several rounds of typing then deleting, followed by a long pause?",
    yes: "Repeated rewrites then hesitation",
    no: "Ordinary editing",
  }),
  hint: () => ({
    text: "Try saying it out loud",
    actions: [
      { id: "speak", label: "Speak" },
      { id: "send-rough", label: "Send it rough" },
    ],
  }),
};

const SAVE = /\b(remember (that|this|my|i)|don'?t forget|keep in mind|note that|make a note)\b/i;
const RECALL =
  /\b(earlier|last time|you (said|mentioned|told me|suggested)|we (talked|discussed|spoke|agreed)|as i (said|mentioned))\b/i;

const memory: TipModule = {
  id: "memory",
  name: "Memory",
  needsText: true,
  needsThread: false,
  pauseMs: TYPING_PAUSE_MS,
  cooldownMs: 60_000,
  trigger: (ctx) => {
    if (SAVE.test(ctx.draft)) return "save";
    if (RECALL.test(ctx.draft)) return "recall";

    return null;
  },
  question: (variant) =>
    variant === "save"
      ? {
          instructions:
            "Is the user asking the assistant to remember a fact or preference about themselves for later?",
          yes: "A request to remember something",
          no: "The phrase is used another way",
        }
      : {
          instructions:
            "Does the draft refer back to something the user and the assistant discussed in an earlier conversation?",
          yes: "Refers to an earlier conversation",
          no: "No reference to a past conversation",
        },
  hint: (variant) =>
    variant === "save"
      ? { text: "Will be saved to memory", actions: [{ id: "keep", label: "OK" }] }
      : { text: "Find it in memory", actions: [{ id: "memory-lens", label: "Memory Lens" }] },
};

export const TIP_MODULES: Record<TipId, TipModule> = {
  "send-key": sendKey,
  "rabbit-hole": rabbitHole,
  "off-topic": offTopic,
  struggling,
  memory,
};

/** Order tips are tried on a pause; the first to trigger is asked. */
export const TIP_PRIORITY: readonly TipId[] = [
  "send-key",
  "memory",
  "struggling",
  "off-topic",
  "rabbit-hole",
];
