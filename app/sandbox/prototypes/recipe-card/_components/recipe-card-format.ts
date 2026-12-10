import type { RecipeCardBlock, RecipeIngredient } from "@/lib/schemas/gen-ui";

/**
 * Prototype-only extension of the shipped recipe block. `stepSummaries` is an open schema
 * question (COA-876): the glance view wants a two-to-four word headline per step, which the
 * gen-ui contract does not carry today. Without it, the card falls back to each step's first
 * sentence, clamped to one line.
 */
export type RecipeCardNextBlock = RecipeCardBlock & {
  stepSummaries?: string[];
};

/** "~1 hr 45 min incl. cooling" → { value: "~1 hr 45 min", qualifier: "incl. cooling" }. */
export function splitTimeQualifier(raw: string): { value: string; qualifier?: string } {
  const paren = raw.match(/^(.*?)\s*\((.+)\)\s*$/);

  if (paren) return { value: paren[1].trim(), qualifier: paren[2].trim() };

  const incl = raw.match(/^(.*?)\s+(incl\.?.*|including.*|plus.*)$/i);

  if (incl) return { value: incl[1].trim(), qualifier: incl[2].trim() };

  return { value: raw.trim() };
}

/** "1–2 tbsp", "~600 g", "⅓–½ cup" read as measures; "to taste" and "a pinch" do not. */
export function isMeasuredQuantity(ing: RecipeIngredient): boolean {
  return Boolean(ing.quantity && /^[~≈<>]?\s*[\d¼½¾⅓⅔⅛]/.test(ing.quantity.trim()));
}

export function ingredientMeasure(ing: RecipeIngredient): string | undefined {
  const text = [ing.quantity, ing.unit].filter(Boolean).join(" ").trim();

  return text || undefined;
}

/** Headline for a step: the model's summary when present, else its first sentence. */
export function stepHeadline(block: RecipeCardNextBlock, index: number): string {
  const summary = block.stepSummaries?.[index]?.trim();

  if (summary) return summary;

  const step = block.steps[index] ?? "";
  const first = step.match(/^(.+?[.!?])(\s|$)/);

  return (first ? first[1] : step).replace(/[.!?]$/, "");
}

export type RecipeTip = { label?: string; text: string };

/**
 * Splits free-form notes into labelled tips: "Salt: … Storage: … Make-ahead: …".
 * A label is a short capitalised phrase followed by a colon at the start of a sentence.
 * Text before the first label becomes an unlabelled tip.
 */
export function parseTips(notes: string | undefined): RecipeTip[] {
  if (!notes?.trim()) return [];

  const labelPattern = /(^|[.!?]\s+)([A-Z][A-Za-z-]*(?:\s[a-zA-Z-]+){0,2}):\s+/g;
  const marks: { label: string; start: number; bodyStart: number }[] = [];

  for (const match of notes.matchAll(labelPattern)) {
    const start = (match.index ?? 0) + match[1].length;

    marks.push({ label: match[2], start, bodyStart: (match.index ?? 0) + match[0].length });
  }

  if (marks.length === 0) return [{ text: notes.trim() }];

  const tips: RecipeTip[] = [];
  const lead = notes.slice(0, marks[0].start).trim();

  if (lead) tips.push({ text: lead });

  marks.forEach((mark, i) => {
    const end = i + 1 < marks.length ? marks[i + 1].start : notes.length;
    const text = notes.slice(mark.bodyStart, end).trim();

    if (text) tips.push({ label: mark.label, text: text.charAt(0).toUpperCase() + text.slice(1) });
  });

  return tips;
}
