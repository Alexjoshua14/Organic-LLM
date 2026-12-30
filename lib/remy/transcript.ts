import type { UIMessage } from "ai";

import { isToolUIPart } from "ai";
import { z } from "zod";

import { withoutMemoryCopies } from "@/lib/memory/lifecycle/transcript";
import { RecipeCardBodySchema } from "@/lib/schemas/gen-ui/recipe-card";
import { MiseCommandSchema, MisePlanToolOutputSchema } from "@/lib/schemas/mise";
import { PrepPlanInputSchema, PrepPlanToolOutputSchema } from "@/lib/schemas/prep/plan-tool";

// Old thread records may originate from clients. Parse even familiar tool names
// against their actual contracts. A fetched page's raw fallback text is turn-local.
const mealTools = {
  mise_plan: z.object({
    input: z.object({ command: MiseCommandSchema }),
    output: MisePlanToolOutputSchema,
  }),
  prep_plan: z.object({ input: PrepPlanInputSchema, output: PrepPlanToolOutputSchema }),
  fetch_recipe: z.object({
    input: z.object({ url: z.string() }),
    output: z.discriminatedUnion("found", [
      z.object({ found: z.literal(true), recipe: RecipeCardBodySchema }),
      z.object({ found: z.literal(false), sourceUrl: z.string(), error: z.string() }),
    ]),
  }),
};

function isMessage(value: unknown): value is UIMessage {
  if (!value || typeof value !== "object") return false;
  const message = value as Partial<UIMessage>;

  return (
    typeof message.id === "string" &&
    Boolean(message.id.trim()) &&
    (message.role === "user" || message.role === "assistant") &&
    Array.isArray(message.parts) &&
    message.parts.every((part) => typeof part?.type === "string")
  );
}

/**
 * Remy only replays visible turns. Keep completed meal tools when the server supplied
 * them, never client-supplied tool output, reasoning, metadata or old memory events.
 * Rebuild each part so hidden copies cannot ride along on a visible text part.
 */
export function remyTranscript(
  input: readonly unknown[],
  source: "client" | "server"
): UIMessage[] {
  const messages: UIMessage[] = [];

  for (const value of input) {
    if (!isMessage(value)) continue;
    const { id, role, parts } = withoutMemoryCopies(value);
    const clean: UIMessage["parts"] = [];

    for (const part of parts) {
      if (part.type === "text" && typeof part.text === "string" && part.text.trim()) {
        clean.push({ type: "text", text: part.text });
      } else if (
        part.type === "file" &&
        typeof part.url === "string" &&
        typeof part.mediaType === "string"
      ) {
        clean.push({
          type: "file",
          mediaType: part.mediaType,
          url: part.url,
          ...(typeof part.filename === "string" ? { filename: part.filename } : {}),
        });
      } else if (source === "server" && role === "assistant") {
        if (part.type === "step-start") {
          clean.push({ type: "step-start" });
        } else if (
          isToolUIPart(part) &&
          part.state === "output-available" &&
          typeof part.toolCallId === "string"
        ) {
          const name = part.type === "dynamic-tool" ? part.toolName : part.type.slice(5);

          if (name !== "mise_plan" && name !== "fetch_recipe" && name !== "prep_plan") continue;
          const parsed = mealTools[name].safeParse(part);

          if (!parsed.success) continue;
          clean.push({
            type: `tool-${name}`,
            toolCallId: part.toolCallId,
            state: "output-available",
            ...parsed.data,
          });
        }
      }
    }

    if (clean.some((part) => part.type !== "step-start")) {
      messages.push({ id, role, parts: clean });
    }
  }

  return messages;
}
