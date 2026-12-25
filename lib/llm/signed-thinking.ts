import type { ModelMessage } from "ai";

/**
 * Claude signs each thinking block against the system prompt, tools and messages sent before it.
 * Claude 5.6 answers a replayed block with a 400 when any of those changed.
 *
 * Our saved history always changes: only the last messages are sent, turn context is never saved,
 * and the system prompt is rebuilt per request. So replayed turns go without their thinking, on
 * every request. Blocks made inside a running tool loop stay, because that loop only appends.
 *
 * OpenAI and Gemini reasoning has no such check and is left alone.
 */
function isSignedClaudeThinking(part: { type: string; providerOptions?: unknown }): boolean {
  if (part.type !== "reasoning" || !part.providerOptions) return false;

  return Object.values(part.providerOptions).some(
    (options) =>
      typeof options === "object" &&
      options !== null &&
      ("signature" in options || "redactedData" in options)
  );
}

/** Returns the same array when there is nothing to remove. */
export function withoutSignedThinking(messages: ModelMessage[]): ModelMessage[] {
  let changed = false;
  const kept: ModelMessage[] = [];

  for (const message of messages) {
    if (
      message.role !== "assistant" ||
      typeof message.content === "string" ||
      !message.content.some(isSignedClaudeThinking)
    ) {
      kept.push(message);
      continue;
    }

    changed = true;
    const content = message.content.filter((part) => !isSignedClaudeThinking(part));

    // A turn that stopped while still thinking has nothing left, and Claude rejects empty turns.
    if (content.length > 0) kept.push({ ...message, content });
  }

  return changed ? kept : messages;
}
