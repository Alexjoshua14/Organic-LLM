import type { ModelMessage } from "ai";

/**
 * Turns that can be sent again inside a different request. Claude accepts a thinking block only
 * with the exact system prompt, tools and messages that produced it, and never as the last block
 * of an assistant turn, so every block is dropped; text and tool calls stay. Other providers pair
 * reasoning with the call that follows it, so theirs is left alone.
 */
export function replayableMessages(messages: ModelMessage[], modelId: string): ModelMessage[] {
  if (!modelId.startsWith("anthropic/")) return messages;

  return messages.flatMap((message) => {
    if (message.role !== "assistant" || typeof message.content === "string") return [message];
    const content = message.content.filter(
      (part) => part.type !== "reasoning" && !(part.type === "text" && !part.text.trim())
    );

    return content.length > 0 ? [{ ...message, content }] : [];
  });
}

/** Everything up to the last tool result: the evidence, without a closing turn that said nothing. */
export function throughLastToolResult(messages: ModelMessage[]): ModelMessage[] {
  const last = messages.findLastIndex(
    ({ role, content }) =>
      role === "tool" ||
      (Array.isArray(content) && content.some((part) => part.type === "tool-result"))
  );

  return messages.slice(0, last + 1);
}
