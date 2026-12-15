import { chordTokens, type SubmitBinding, type SubmitStep } from "@/lib/core-input/submit-binding";

/**
 * Composer lessons: one-line lessons that teach CoreInput in place, in a small tab on the
 * composer's own edge. A lesson finishes when the person does the thing, not when they read it,
 * and retires once the skill shows up on its own. Progress lives in `lesson-state.ts`; when a
 * lesson may appear lives in `lesson-pacing.ts`. Interaction and motion rules:
 * `docs/design/composer-onboarding.md`.
 *
 * `version`: bump only when the lesson teaches something new and people who finished or declined
 * it should see it again. Copy polish keeps the version.
 */

export const COMPOSER_LESSON_IDS = [
  "send-key",
  "search-memory",
  "btw",
  "thread-reference",
] as const;

export type ComposerLessonId = (typeof COMPOSER_LESSON_IDS)[number];

export type ComposerLessonSurface = "chat" | "arcadia";

/** When a lesson may appear on its own. Every lesson can also be asked for (Guide, Aion). */
export type ComposerLessonPush =
  /** Enter added a line where the person probably meant to send, and they paused or undid it. */
  | "slip"
  /** A reply landed and the composer is idle and empty. */
  | "after-reply"
  /** A message starting "btw" went out as a normal message, and its reply landed. */
  | "after-btw-text"
  /** Never on its own. */
  | "pull";

export type LessonMastery = {
  /** Unprompted uses needed before the lesson counts as Learned. */
  uses: number;
  /** …on at least this many local calendar days. */
  days: number;
  /** …with at least this many uses since the last slip (lessons that track slips). */
  streak?: number;
};

export type ComposerLessonDefinition = {
  id: ComposerLessonId;
  version: number;
  /** Guide row title and Aion card title. */
  title: string;
  /** One line for the Guide row and Aion's card. */
  summary: string;
  surfaces: readonly ComposerLessonSurface[];
  push: ComposerLessonPush;
  /**
   * `everyone` may push outside the new-account window: it teaches a change to how existing
   * people already work. `new` follows the window like feature tips.
   */
  audience: "everyone" | "new";
  /** Teaches a key, so it needs a fine pointer (a keyboard is likely). */
  keyboard?: boolean;
  /** These must be finished or declined before this one may push. */
  after?: readonly ComposerLessonId[];
  /** Arcadia needs an assistant message in the thread first. */
  needsReply?: boolean;
  /** The feature tip this lesson replaces: someone who already closed that tip is not pushed. */
  replacesTip?: { id: string; version: number };
  mastery: LessonMastery;
};

export const COMPOSER_LESSONS: Record<ComposerLessonId, ComposerLessonDefinition> = {
  "send-key": {
    id: "send-key",
    version: 1,
    title: "Send with your send key",
    summary: "Enter adds a line. Your send key sends.",
    surfaces: ["arcadia"],
    push: "slip",
    audience: "everyone",
    keyboard: true,
    mastery: { uses: 5, days: 2, streak: 5 },
  },
  "search-memory": {
    id: "search-memory",
    version: 1,
    title: "Search and memory",
    summary: "Web search looks things up. Memory saves and recalls.",
    surfaces: ["chat", "arcadia"],
    push: "after-reply",
    audience: "new",
    replacesTip: { id: "composer-search-memory", version: 2 },
    mastery: { uses: 2, days: 2 },
  },
  btw: {
    id: "btw",
    version: 1,
    title: "Ask on the side with /btw",
    summary: "/btw asks about this thread without adding to it.",
    surfaces: ["arcadia"],
    push: "after-btw-text",
    audience: "new",
    after: ["send-key", "search-memory"],
    needsReply: true,
    mastery: { uses: 2, days: 2 },
  },
  "thread-reference": {
    id: "thread-reference",
    version: 1,
    title: "Bring in another thread",
    summary: "Attach a thread so its context goes with your message.",
    surfaces: ["chat", "arcadia"],
    push: "pull",
    audience: "new",
    mastery: { uses: 2, days: 2 },
  },
};

export function isComposerLessonId(id: string): id is ComposerLessonId {
  return (COMPOSER_LESSON_IDS as readonly string[]).includes(id);
}

export function getComposerLesson(id: ComposerLessonId): ComposerLessonDefinition {
  return COMPOSER_LESSONS[id];
}

// --- Copy ----------------------------------------------------------------------------------

/** A run of lesson text. Keys render as keycaps, icons as the composer's own chip icons. */
export type LessonPart =
  | { text: string }
  /** One chord, modifiers first: each entry is one keycap. */
  | { keys: readonly string[] }
  | { icon: "search" | "memory" }
  | { code: string };

/** Keycap labels: the key's symbol (if it has one), then its name in words. */
const MODIFIER_CAPS = {
  apple: { ctrl: "⌃ Control", alt: "⌥ Option", shift: "⇧ Shift", meta: "⌘ Command" },
  other: { ctrl: "Ctrl", alt: "Alt", shift: "⇧ Shift", meta: "⊞ Win" },
} as const;

/** A keycap's name in words, without its symbol: "⇧ Shift" → "Shift". */
function capWords(cap: string): string {
  return cap.replace(/^\W+\s/, "");
}

/** Keys in words, for facts and announcements: "Shift+Enter", "Ctrl+X then Ctrl+S". */
export function bindingWords(binding: { steps: readonly SubmitStep[] }, apple: boolean): string {
  return binding.steps
    .map((step) => stepKeycaps(step, apple).map(capWords).join("+"))
    .join(" then ");
}

/** One step as keycaps: `["⇧ Shift", "↵ Enter"]`. */
export function stepKeycaps(step: SubmitStep, apple: boolean): string[] {
  const names = apple ? MODIFIER_CAPS.apple : MODIFIER_CAPS.other;
  const caps: string[] = [];

  if (step.mod) caps.push(apple ? names.meta : names.ctrl);
  else {
    if (step.ctrl) caps.push(names.ctrl);
    if (step.alt) caps.push(names.alt);
    if (step.shift) caps.push(names.shift);
    if (step.meta) caps.push(names.meta);
  }
  const key = chordTokens(step, apple).at(-1) ?? step.key;

  caps.push(key === "Enter" ? "↵ Enter" : key);

  return caps;
}

/** Keycap labels a key event is holding down, in the same words as `stepKeycaps`. */
export function pressedKeycaps(
  event: Pick<KeyboardEvent, "key" | "shiftKey" | "ctrlKey" | "altKey" | "metaKey">,
  apple: boolean
): Set<string> {
  const names = apple ? MODIFIER_CAPS.apple : MODIFIER_CAPS.other;
  const caps = new Set<string>();

  if (event.shiftKey) caps.add(names.shift);
  if (event.ctrlKey) caps.add(names.ctrl);
  if (event.altKey) caps.add(names.alt);
  if (event.metaKey) caps.add(names.meta);
  if (event.key === "Enter") caps.add("↵ Enter");
  else if (event.key.length === 1) caps.add(event.key.toUpperCase());

  return caps;
}

/**
 * The send-key lesson, built from the person's own binding. `pulled` is the asked-for wording:
 * no slip happened, so it does not open by correcting one.
 */
export function sendKeyInstruction(
  binding: SubmitBinding,
  apple: boolean,
  pulled = false
): LessonPart[] {
  const lead = pulled ? "Write a line, then " : "Enter adds a line. To send, ";
  const [first, second] = binding.steps;
  const caps = stepKeycaps(first, apple);

  if (second) {
    return [
      { text: `${lead}press ` },
      { keys: caps },
      { text: ", then " },
      { keys: stepKeycaps(second, apple) },
      { text: "." },
    ];
  }

  const modifiers = caps.slice(0, -1);
  const key = caps.slice(-1);

  if (modifiers.length === 0) return [{ text: `${lead}press ` }, { keys: key }, { text: "." }];

  return [
    { text: `${lead}hold ` },
    { keys: modifiers },
    { text: " and press " },
    { keys: key },
    { text: "." },
  ];
}

/** What changed, stated plainly once a lesson is done. Never praise. Keys in words. */
export function sendKeyFact(binding: SubmitBinding, apple: boolean): string {
  return `${bindingWords(binding, apple)} sends. Enter adds a line.`;
}

/**
 * Icons sit beside the control's own name (the chips are "Web search" and "Memory"), so the
 * spoken text needs no word for the icon itself.
 */
export const STATIC_LESSON_INSTRUCTIONS: Record<
  Exclude<ComposerLessonId, "send-key">,
  readonly LessonPart[]
> = {
  "search-memory": [
    { text: "Tap " },
    { icon: "search" },
    { text: " Web search or " },
    { icon: "memory" },
    { text: " Memory to switch it." },
  ],
  btw: [{ text: "Type " }, { code: "/btw" }, { text: " and a question to ask on the side." }],
  "thread-reference": [{ text: "Open + to bring in another thread, or paste one." }],
};

/** The compact layout's first step: the chips are inside Options. */
export const SEARCH_MEMORY_OPTIONS_STEP: readonly LessonPart[] = [
  { text: "Open Options to find " },
  { icon: "search" },
  { text: " Web search and " },
  { icon: "memory" },
  { text: " Memory." },
];

export function toggleFact(field: "webSearch" | "memories", on: boolean): string {
  if (field === "webSearch") {
    return on
      ? "Web search on. Replies can look things up."
      : "Web search off. Replies won’t search the web.";
  }

  return on
    ? "Memory on. Replies can recall and save."
    : "Memory off. Nothing is saved or recalled.";
}

export const BTW_FACT = "Asked on the side. This thread is unchanged.";

/** The guided run's last word: calm, no praise, and where to find the lessons again. */
export const LESSON_RUN_DONE = "That’s the composer. Replay any lesson from the Guide.";
export const THREAD_REFERENCE_FACT = "Thread attached. Its context goes with your next message.";

/** Plain text of a lesson line, for screen readers: keys in words, icons silent. */
export function lessonPartsText(parts: readonly LessonPart[]): string {
  const text = parts
    .map((part) => {
      if ("text" in part) return part.text;
      if ("keys" in part) return part.keys.map(capWords).join("+");
      if ("code" in part) return part.code;

      return "";
    })
    .join("")
    .replaceAll(" · ", "; ")
    .replace(/\s+/g, " ")
    .trim();

  return text.charAt(0).toUpperCase() + text.slice(1);
}

// --- Tricks (Guide only) -------------------------------------------------------------------

export type ComposerTrick = {
  id: string;
  title: string;
  body: string;
  /** The body on a Mac, when its keys differ. */
  appleBody?: string;
  surfaces: readonly ComposerLessonSurface[];
  /** Teaches a key: left out on touch devices, where Return adds a line and Send sends. */
  keyboard?: boolean;
};

/** Read-on-demand composer tricks for Guide → Composer. Never shown on their own. */
export const COMPOSER_TRICKS: readonly ComposerTrick[] = [
  {
    id: "own-send-key",
    title: "Pick your own send key",
    body: "Settings → Chats sets Arcadia’s send key: Enter, Shift+Enter, Ctrl+Enter, any shortcut, or two steps like Ctrl+X then Ctrl+S.",
    appleBody:
      "Settings → Chats sets Arcadia’s send key: Enter, ⇧Enter, ⌘Enter, any shortcut, or two steps like ⌃X then ⌃S.",
    surfaces: ["arcadia"],
    keyboard: true,
  },
  {
    id: "slash-commands",
    title: "Type / for commands",
    body: "A / at the start of the draft lists what the composer can do here, like /btw.",
    surfaces: ["arcadia"],
  },
  {
    id: "backspace-attachment",
    title: "Backspace removes an attachment",
    body: "With the draft empty, Backspace removes the last file you attached.",
    surfaces: ["chat", "arcadia"],
  },
  {
    id: "paste-thread",
    title: "Paste a thread",
    body: "Copy a thread from its menu and paste it into the draft. It attaches instead of pasting text.",
    surfaces: ["chat", "arcadia"],
  },
  {
    id: "thread-settings",
    title: "Thread settings",
    body: "Ctrl+. opens this thread’s settings in Arcadia.",
    appleBody: "⌘. opens this thread’s settings in Arcadia.",
    surfaces: ["arcadia"],
    keyboard: true,
  },
];
