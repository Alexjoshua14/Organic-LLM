import { createHash } from "node:crypto";

import type { SpeakModalities } from "@/lib/schemas/speak-modalities";
import type { SpeakRealtimeInstructionOptions } from "@/lib/system-prompt/speak-realtime";

/**
 * The option combinations that pin Speak's Realtime instructions byte for byte. The fixtures in
 * `tests/fixtures/speak-realtime-instructions/` are the deliberately captured current output of
 * `buildSpeakRealtimeInstructions` (last re-captured 2026-12-09 for adaptive spoken length), so
 * any drift in Speak's prompt (and with it the prompt-cache prefix) fails
 * `tests/unit/speak-realtime-pin.test.ts`. See `tests/fixtures/README.md` for how to re-capture.
 */
export type SpeakInstructionCase = {
  key: string;
  modalities: SpeakModalities;
  /** Left undefined on purpose in the "options omitted" cases: that is the default-parameter path. */
  options?: SpeakRealtimeInstructionOptions;
};

const SESSION_CONTEXT = "Conversation so far:\nWe planned a trip.";
const SUBAGENT_CONTEXT = 'You are voicing the Arcadia subagent "Reed" (role: coder).';

/** Dynamic tails: each one goes through a different branch of the builder's trailing sections. */
const TAIL_VARIANTS: ReadonlyArray<readonly [string, SpeakRealtimeInstructionOptions]> = [
  ["resumed-context", { resumed: true, sessionContext: SESSION_CONTEXT }],
  ["resumed-no-context", { resumed: true }],
  ["resumed-null-context", { resumed: true, sessionContext: null }],
  ["resumed-blank-context", { resumed: true, sessionContext: "  \n " }],
  ["context-not-resumed", { resumed: false, sessionContext: SESSION_CONTEXT }],
  ["subagent", { subagentContext: SUBAGENT_CONTEXT }],
  ["subagent-padded", { subagentContext: `  \n${SUBAGENT_CONTEXT}\n  ` }],
  ["subagent-blank", { subagentContext: "   " }],
  ["subagent-null", { subagentContext: null }],
  [
    "subagent-resumed-context",
    { subagentContext: SUBAGENT_CONTEXT, resumed: true, sessionContext: SESSION_CONTEXT },
  ],
];

const bit = (value: boolean) => (value ? "1" : "0");

function modalityLabel({ text, genUi, web }: SpeakModalities): string {
  return `text=${bit(text)} genUi=${bit(genUi)} web=${bit(web)}`;
}

/** Every on/off combination of the three visual channels. */
function allModalities(): SpeakModalities[] {
  const combos: SpeakModalities[] = [];

  for (let mask = 0; mask < 8; mask += 1) {
    combos.push({ text: (mask & 1) === 1, genUi: (mask & 2) === 2, web: (mask & 4) === 4 });
  }

  return combos;
}

function flagLabel(memoryEnabled: boolean, ergonEnabled: boolean): string {
  return `memory=${bit(memoryEnabled)} ergon=${bit(ergonEnabled)}`;
}

export function speakInstructionCaseKey(
  modalities: SpeakModalities,
  variant: string,
  flags?: { memoryEnabled: boolean; ergonEnabled: boolean }
): string {
  const parts = [modalityLabel(modalities)];

  if (flags) parts.push(flagLabel(flags.memoryEnabled, flags.ergonEnabled));
  parts.push(variant);

  return parts.join(" | ");
}

/**
 * - 8 modality combinations x memory on/off x Ergon on/off, with no continuity (32)
 * - the 8 modality combinations with `options` omitted entirely (8)
 * - two modality bases x (memory, Ergon) both off / both on x 10 dynamic tails (40)
 */
export function speakInstructionCases(): SpeakInstructionCase[] {
  const cases: SpeakInstructionCase[] = [];
  const flagPairs = [
    { memoryEnabled: false, ergonEnabled: false },
    { memoryEnabled: true, ergonEnabled: true },
  ];

  for (const modalities of allModalities()) {
    for (const memoryEnabled of [false, true]) {
      for (const ergonEnabled of [false, true]) {
        cases.push({
          key: speakInstructionCaseKey(modalities, "base", { memoryEnabled, ergonEnabled }),
          modalities,
          options: { memoryEnabled, ergonEnabled },
        });
      }
    }
    cases.push({ key: speakInstructionCaseKey(modalities, "options-omitted"), modalities });
  }

  const tailBases: SpeakModalities[] = [
    { text: true, genUi: false, web: false },
    { text: true, genUi: true, web: true },
  ];

  for (const modalities of tailBases) {
    for (const flags of flagPairs) {
      for (const [variant, tail] of TAIL_VARIANTS) {
        cases.push({
          key: speakInstructionCaseKey(modalities, variant, flags),
          modalities,
          options: { ...flags, ...tail },
        });
      }
    }
  }

  return cases;
}

/** Cases whose full text is kept readable, so a failure shows a real diff and not just a hash. */
export const SPEAK_GOLDEN_CASES: ReadonlyArray<{ file: string; key: string }> = [
  {
    file: "default.txt",
    key: speakInstructionCaseKey({ text: true, genUi: false, web: false }, "options-omitted"),
  },
  {
    file: "voice-only.txt",
    key: speakInstructionCaseKey({ text: false, genUi: false, web: false }, "base", {
      memoryEnabled: false,
      ergonEnabled: false,
    }),
  },
  {
    file: "full.txt",
    key: speakInstructionCaseKey({ text: true, genUi: true, web: true }, "subagent-resumed-context", {
      memoryEnabled: true,
      ergonEnabled: true,
    }),
  },
];

export function hashSpeakInstructions(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}
