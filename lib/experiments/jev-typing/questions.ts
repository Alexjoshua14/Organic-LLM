/**
 * Question sets Jev answers about a draft while the user types (COA-924). Jev is a decision
 * model: typed questions in, typed answers out, no text. Shared by the route and the dashboard,
 * so it imports nothing server-only.
 */

export const JEV_TYPING_PRESETS = ["compose", "ready"] as const;
export type JevTypingPreset = (typeof JEV_TYPING_PRESETS)[number];

type BooleanQuestion = {
  type: "boolean";
  instructions: string;
  criteria: { true: string; false: string };
};
type ChoiceQuestion = {
  type: "choice";
  instructions: string;
  criteria: Record<string, string>;
};
export type TypingQuestion = (BooleanQuestion | ChoiceQuestion) & { label: string };

const READY: TypingQuestion = {
  label: "Ready",
  type: "boolean",
  instructions: "Is this draft a complete thought the user could send as is?",
  criteria: {
    true: "A complete message",
    false: "Still mid-thought, cut off, or empty of meaning",
  },
};

export const JEV_TYPING_QUESTIONS: Record<JevTypingPreset, Record<string, TypingQuestion>> = {
  compose: {
    intent: {
      label: "Intent",
      type: "choice",
      instructions: "What is the user trying to get from the assistant with this draft?",
      criteria: {
        ask: "An answer to a question",
        make: "Something built or written: code, prose, a plan",
        explore: "Open-ended exploration or brainstorming",
        chat: "Casual conversation",
      },
    },
    effort: {
      label: "Effort",
      type: "choice",
      instructions: "How much reasoning will a good reply need?",
      criteria: {
        low: "Quick or casual",
        medium: "Ordinary professional work",
        high: "Hard, novel or rigorous",
      },
    },
    search: {
      label: "Search",
      type: "boolean",
      instructions: "Would a good reply need fresh information from the web?",
      criteria: {
        true: "Needs current or external facts",
        false: "Answerable without the web",
      },
    },
    ready: READY,
  },
  ready: { ready: READY },
};

/** One answer, normalised for display: the winner plus every option's probability. */
export type TypingAnswer = {
  id: string;
  label: string;
  kind: "boolean" | "choice";
  /** The winning option key (`"true"` / `"false"` for booleans). */
  value: string;
  options: { key: string; probability: number }[];
};

type RawAnswer =
  | { type?: string; probability?: number; choice?: string; probabilities?: Record<string, number> }
  | undefined;

function clamp01(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

/**
 * Jev's raw answers → display rows in question order. Pure. A missing boolean reads as 0; a
 * choice without probabilities puts all weight on the chosen option.
 */
export function normalizeTypingAnswers(
  preset: JevTypingPreset,
  answers: Record<string, RawAnswer>
): TypingAnswer[] {
  return Object.entries(JEV_TYPING_QUESTIONS[preset]).map(([id, question]) => {
    const raw = answers[id];

    if (question.type === "boolean") {
      const yes = clamp01(raw?.probability);

      return {
        id,
        label: question.label,
        kind: "boolean",
        value: yes >= 0.5 ? "true" : "false",
        options: [
          { key: "true", probability: yes },
          { key: "false", probability: 1 - yes },
        ],
      };
    }

    const keys = Object.keys(question.criteria);
    const choice = keys.includes(raw?.choice ?? "") ? (raw?.choice as string) : keys[0];
    const probabilities = raw?.probabilities;

    return {
      id,
      label: question.label,
      kind: "choice",
      value: choice,
      options: keys.map((key) => ({
        key,
        probability: probabilities ? clamp01(probabilities[key]) : key === choice ? 1 : 0,
      })),
    };
  });
}

/** The question map `experimental_decide` takes (labels stripped). */
export function decideQuestions(preset: JevTypingPreset) {
  return Object.fromEntries(
    Object.entries(JEV_TYPING_QUESTIONS[preset]).map(([id, { label: _label, ...question }]) => [
      id,
      question,
    ])
  );
}

export function isJevTypingPreset(value: unknown): value is JevTypingPreset {
  return JEV_TYPING_PRESETS.includes(value as JevTypingPreset);
}
