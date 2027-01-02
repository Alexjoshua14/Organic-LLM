import { spendUnavailableError } from "./errors";

import { estimateTokenCountSync } from "@/lib/chat/tokenizer";
import { getModelCost, hasModelCost } from "@/lib/rate-limit/llm-cost";

// Count the final provider prompt, schema and tools. No cache discount is allowed
// before dispatch. The minimum covers provider framing and differing vocabularies.
const FRAMING_TOKENS = 1_500;
const FILE_PART_TOKENS = 4_096;
const CHUNK = 1_024;

function textTokens(text: string): number {
  let total = 0;

  // Bound the tokenizer's work for long unbroken strings such as opaque tool output.
  for (let i = 0; i < text.length; i += CHUNK) {
    const block = text.slice(i, i + CHUNK);

    total += Math.max(estimateTokenCountSync(block), Math.ceil(block.length / 3));
  }

  return total;
}

function partTokens(part: unknown): number {
  if (typeof part === "string") return textTokens(part);
  if (part == null) return 0;
  if (
    typeof part === "object" &&
    "type" in part &&
    (part.type === "image" || part.type === "file")
  ) {
    // Avoid tokenizing binary/image data as prose. Charge each image separately.
    const media = "mediaType" in part ? part.mediaType : null;

    if (part.type === "image" || (typeof media === "string" && media.startsWith("image/"))) {
      return FILE_PART_TOKENS;
    }
    // Document and audio expansion is unknown until extraction. Only locally
    // available text can be counted without fetching an untrusted URL.
    if (media !== "text/plain" || !("data" in part)) throw spendUnavailableError();
    if (part.data instanceof Uint8Array) return textTokens(new TextDecoder().decode(part.data));
    throw spendUnavailableError();
  }

  return textTokens(JSON.stringify(part));
}

export function estimateInputTokens(args: {
  messages?: ReadonlyArray<{ content?: unknown }>;
  instructions?: unknown;
  prompt?: unknown;
}): number {
  let tokens = FRAMING_TOKENS;

  for (const message of args.messages ?? []) {
    const content = message.content;

    tokens += 12;
    tokens += Array.isArray(content)
      ? content.reduce<number>((sum, part) => sum + partTokens(part), 0)
      : partTokens(content);
  }

  return tokens + partTokens(args.instructions) + partTokens(args.prompt);
}

/** Prices in µ$ per token, which equal the table's $ per million tokens. */
export function modelMicrosPerToken(modelId: string): { input: number; output: number } {
  if (!hasModelCost(modelId)) throw spendUnavailableError();
  const cost = getModelCost(modelId);

  return { input: cost.inputPerMillion, output: cost.outputPerMillion };
}

/** The worst-case cost of one call in µ$, priced with a cold cache. */
export function worstCaseMicros(args: {
  modelId: string;
  inputTokens: number;
  maxOutputTokens: number;
}): number {
  const price = modelMicrosPerToken(args.modelId);

  return args.inputTokens * price.input + args.maxOutputTokens * price.output;
}
