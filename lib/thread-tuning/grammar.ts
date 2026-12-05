/**
 * Intent labels follow the knowledge-capsule grammar (the same caps thread titles use), read in
 * intent order: **action** (a gerund cue, ≤2 words) + optional **qualifier** (≤2) + **subject**
 * (≤2), at most 5 words. "Ideating advanced tech product" is action "Ideating", qualifier
 * "advanced", subject "tech product".
 *
 * Client-safe: starters are validated here on both sides.
 */

import {
  KNOWLEDGE_CAPSULE_SLOT_MAX_WORDS,
  KNOWLEDGE_CAPSULE_TITLE_MAX_WORDS,
  splitWords,
} from "@/lib/llm/knowledge-capsule-title-grammar";

export type IntentLabelSlots = {
  action: string;
  qualifier: string;
  subject: string;
};

export const INTENT_LABEL_MAX_WORDS = KNOWLEDGE_CAPSULE_TITLE_MAX_WORDS;
export const INTENT_SLOT_MAX_WORDS = KNOWLEDGE_CAPSULE_SLOT_MAX_WORDS;

/** Prompt fragment both the intake and the starter generator use, so they agree on the shape. */
export const INTENT_GRAMMAR_PROMPT = `Intent label grammar (required):
- action: 1-2 words, a gerund that names the kind of work ("Ideating", "Debugging", "Researching", "Drafting")
- qualifier: 0-2 words that sharpen the subject ("advanced", "production", "first-time")
- subject: 1-2 words, the concrete thing ("tech product", "payment webhooks")
- read as: action + qualifier + subject, at most 5 words, sentence case, no punctuation
Examples: "Ideating advanced tech product", "Debugging production webhooks", "Researching battery chemistry", "Drafting investor update"`;

const DISALLOWED_CHARS = /[^\p{L}\p{N}\s&+#.'-]/u;

function capWords(text: string, max: number): string {
  return splitWords(text).slice(0, max).join(" ");
}

function sentenceCase(text: string): string {
  const trimmed = text.trim();

  if (!trimmed) return trimmed;

  return trimmed[0]!.toUpperCase() + trimmed.slice(1);
}

/** action + qualifier + subject, each slot capped, the whole label capped at 5 words. */
export function joinIntentLabel(slots: IntentLabelSlots): string {
  const action = capWords(slots.action, INTENT_SLOT_MAX_WORDS);
  const subject = capWords(slots.subject, INTENT_SLOT_MAX_WORDS);
  let qualifier = capWords(slots.qualifier, INTENT_SLOT_MAX_WORDS);
  const count = (s: string) => splitWords(s).length;

  // Over the cap: the qualifier gives way first, as it does for capsule titles.
  while (qualifier && count(action) + count(qualifier) + count(subject) > INTENT_LABEL_MAX_WORDS) {
    qualifier = splitWords(qualifier).slice(0, -1).join(" ");
  }

  return sentenceCase(
    [action, qualifier, subject]
      .filter((part) => part.length > 0)
      .join(" ")
      .replace(/\s+/g, " ")
  );
}

/** A label the panel and the brief can show as-is: 2-5 words, a gerund first, no stray punctuation. */
export function isIntentLabel(label: string): boolean {
  const trimmed = label.trim();

  if (!trimmed || DISALLOWED_CHARS.test(trimmed)) return false;
  const words = splitWords(trimmed);

  if (words.length < 2 || words.length > INTENT_LABEL_MAX_WORDS) return false;

  return /ing$/i.test(words[0]!);
}

const FILLER =
  /^(?:(?:i'?m|i am|we'?re|we are)\s+)?(?:(?:currently|just|really)\s+)?(?:(?:trying|going|looking|hoping|wanting)\s+to\s+|working\s+on\s+|(?:help|helping)\s+(?:me\s+)?(?:with\s+)?|(?:i\s+)?(?:want|need)\s+to\s+)?/i;

/**
 * Deterministic label for when no model is available: drop filler, keep the first five words,
 * sentence case. It may not open with a gerund; the brief quotes the owner's own words then.
 */
export function fallbackIntentLabel(text: string): string {
  const cleaned = text
    .replace(/[\r\n]+/g, " ")
    .replace(FILLER, "")
    .replace(/[^\p{L}\p{N}\s&+#.'-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

  return sentenceCase(splitWords(cleaned).slice(0, INTENT_LABEL_MAX_WORDS).join(" "));
}

/** Curated starters for when the generator is unavailable or returns nothing usable. */
export const FALLBACK_INTENT_STARTERS = [
  "Ideating advanced tech product",
  "Debugging production incident",
  "Researching market landscape",
  "Drafting launch narrative",
  "Designing system architecture",
  "Learning new framework",
] as const;

export const FALLBACK_PERSONA_STARTERS = [
  "Be more concise",
  "Challenge my assumptions",
  "Lead with the answer",
  "Ask before assuming",
  "Use fewer bullet points",
  "Explain like a senior engineer",
] as const;

/** Persona starters: short imperatives, ≤ 8 words, plain words only. */
export function isPersonaStarter(text: string): boolean {
  const trimmed = text.trim();

  if (!trimmed || trimmed.length > 60 || DISALLOWED_CHARS.test(trimmed)) return false;
  const words = splitWords(trimmed);

  return words.length >= 2 && words.length <= 8;
}
