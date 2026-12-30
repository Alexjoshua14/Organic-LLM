import { createHash } from "crypto";

import { createGateway } from "@ai-sdk/gateway";

/**
 * A model endpoint behind the real AI Gateway client. It answers from a script and refuses, as
 * Claude documents it, a request that:
 *  - ends on an assistant turn, or has an assistant turn ending in thinking;
 *  - has an empty text block, or a tool call without its result in the next turn;
 *  - replays thinking after the system prompt, tools or an earlier turn changed.
 * This is a model of the rules, not the provider: passing here is not proof of a live call.
 */
type Part = {
  type: string;
  text?: string;
  toolCallId?: string;
  providerOptions?: { anthropic?: { signature?: string } };
};
type PromptMessage = { role: string; content: string | Part[] };
export type GatewayRequest = {
  prompt: PromptMessage[];
  tools?: Array<{ name: string }>;
  toolChoice?: { type: string };
  maxOutputTokens?: number;
};
export type Reply = Array<Record<string, unknown>> | { finish: string; content: Reply & unknown[] };

export const thinking = { type: "reasoning", text: "" };
export const says = (text: string) => ({ type: "text", text });
let calls = 0;
export const callsTool = (toolName: string, input: unknown) => ({
  type: "tool-call",
  toolCallId: `call-${++calls}`,
  toolName,
  input: JSON.stringify(input),
});

const partsOf = ({ content }: PromptMessage): Part[] =>
  typeof content === "string" ? [{ type: "text", text: content }] : content;

/** Claude's two roles: tool results travel in the user turn, and neighbours merge. */
function turns(prompt: PromptMessage[]) {
  const merged: Array<{ role: "user" | "assistant"; parts: Part[] }> = [];

  for (const message of prompt) {
    if (message.role === "system") continue;
    const role = message.role === "assistant" ? "assistant" : "user";
    const previous = merged.at(-1);

    if (previous?.role === role) previous.parts.push(...partsOf(message));
    else merged.push({ role, parts: [...partsOf(message)] });
  }

  return merged;
}

/** What a thinking block is tied to. Tool choice `none` sends no tools, as the SDK's client does. */
function prefix({ tools, toolChoice }: GatewayRequest, before: PromptMessage[]): string {
  const visible = before.map((message) => ({
    role: message.role,
    parts: partsOf(message)
      .filter((part) => part.type !== "reasoning")
      .map(({ providerOptions: _, ...part }) => part),
  }));

  return createHash("sha256")
    .update(JSON.stringify([toolChoice?.type === "none" ? null : (tools ?? null), visible]))
    .digest("hex");
}

export function claudeRefusal(request: GatewayRequest, checkPrefix = true): string | null {
  const wire = turns(request.prompt);

  for (const [index, { role, parts }] of wire.entries()) {
    if (parts.some((part) => part.type === "text" && !part.text?.trim()))
      return `messages.${index}: text content blocks must contain non-whitespace text`;
    if (role !== "assistant") continue;
    if (parts.at(-1)?.type === "reasoning")
      return `messages.${index}: The final block in an assistant message cannot be \`thinking\`.`;
    const results = new Set(wire[index + 1]?.parts.map((part) => part.toolCallId));

    if (parts.some((part) => part.type === "tool-call" && !results.has(part.toolCallId)))
      return `messages.${index}: tool_use ids were found without tool_result blocks`;
  }
  if (wire.at(-1)?.role !== "user") return "This model does not support assistant message prefill.";
  if (!checkPrefix) return null;
  for (const [index, message] of request.prompt.entries()) {
    const expected = prefix(request, request.prompt.slice(0, index));

    for (const part of partsOf(message))
      if (part.type === "reasoning" && part.providerOptions?.anthropic?.signature !== expected)
        return "Invalid `signature` in `thinking` block. The block is bound to a different conversation.";
  }

  return null;
}

/**
 * Installs the endpoint as the default provider. Every request is kept, refused ones too.
 * `structure` skips the thinking-prefix check, which Claude documents as not always enforced;
 * `none` accepts anything, for other providers.
 */
export function installClaudeGateway(rules: "all" | "structure" | "none" = "all") {
  const previous = globalThis.AI_SDK_DEFAULT_PROVIDER;
  const requests: GatewayRequest[] = [];
  const script: Reply[] = [];
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });

  globalThis.AI_SDK_DEFAULT_PROVIDER = createGateway({
    apiKey: "offline",
    baseURL: "http://offline.invalid",
    fetch: (async (_url: unknown, init: RequestInit) => {
      init.signal?.throwIfAborted();
      const request = JSON.parse(String(init.body)) as GatewayRequest;

      requests.push(request);
      const refusal = rules === "none" ? null : claudeRefusal(request, rules === "all");

      if (refusal) return json({ error: { message: refusal, type: "invalid_request_error" } }, 400);
      const reply = script.shift();

      if (!reply) throw new Error("The test scripted no reply for this request.");
      const content = (Array.isArray(reply) ? reply : reply.content) as Array<{ type: string }>;
      const finish = Array.isArray(reply)
        ? content.some(({ type }) => type === "tool-call")
          ? "tool-calls"
          : "stop"
        : reply.finish;
      const signature = prefix(request, request.prompt);

      return json({
        content: content.map((part) =>
          part.type === "reasoning"
            ? { ...part, providerMetadata: { anthropic: { signature } } }
            : part
        ),
        finishReason: { unified: finish, raw: finish },
        usage: {
          inputTokens: { total: 1_000, noCache: 1_000, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 50, text: 25, reasoning: 25 },
        },
        warnings: [],
      });
    }) as unknown as typeof fetch,
  });

  return {
    requests,
    script,
    restore: () => {
      globalThis.AI_SDK_DEFAULT_PROVIDER = previous;
    },
  };
}
