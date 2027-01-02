import { tool } from "ai";
import { z } from "zod";

import { createLogger } from "@/lib/logger";
import {
  ChoiceBlockSchema,
  DisplayGenUIBlockSchema,
  extractGenUIBlockFromToolOutput,
  ModelGenUIBlockSchema,
  peekGenUIBlockType,
  type GenUIChatBlock,
} from "@/lib/schemas/gen-ui";
import {
  COMPOSITION_TOOL_GUIDANCE,
  CompositionBlockSchema,
} from "@/lib/schemas/gen-ui/composition";
import { GEN_UI_CHOICE_GUIDANCE } from "@/lib/system-prompt/gen-ui";

const logger = createLogger("lib/llm/gen-ui-tool.ts");

export const RENDER_GEN_UI_TOOL_NAME = "render_gen_ui";

const ModelGenUIChatBlockSchema = z.discriminatedUnion("type", [
  ...ModelGenUIBlockSchema.options,
  CompositionBlockSchema,
]);

export function createRenderGenUiTool(
  config: { allowComposition?: boolean } | "all" | "choice-only" | "display-only" = {}
) {
  const mode = typeof config === "string" ? config : "all";
  const allowComposition = typeof config === "object" && config.allowComposition;
  const schema =
    mode === "choice-only"
      ? ChoiceBlockSchema
      : mode === "display-only"
        ? DisplayGenUIBlockSchema
        : allowComposition
          ? ModelGenUIChatBlockSchema
          : ModelGenUIBlockSchema;
  let callsThisTurn = 0;
  let firstBlock: GenUIChatBlock | null = null;

  return tool({
    description:
      // Which type to use, and when, lives in one place: the Structured UI section of the
      // system prompt (lib/system-prompt/gen-ui.ts). The schema carries the shapes.
      "Render one structured UI block in the chat thread, at most once per assistant turn, and only when its shape fits the answer better than prose. Pass it as `block`. Choose the type with the Structured UI instructions in the system prompt; use only the types they allow." +
      (mode === "display-only" ? "" : `\n${GEN_UI_CHOICE_GUIDANCE}`) +
      (allowComposition ? `\n${COMPOSITION_TOOL_GUIDANCE}` : ""),
    inputSchema: z.object({ block: schema }),
    execute: async ({ block }) => {
      callsThisTurn += 1;

      if (callsThisTurn > 1) {
        logger.warn("render_gen_ui", "maxCallsPerTurn exceeded", {
          event: "gen_ui_max_calls_exceeded",
          type: block.type,
          callIndex: callsThisTurn,
        });
        if (firstBlock) {
          return { block: firstBlock };
        }
      }

      firstBlock = block;

      const blockSizeBytes = new TextEncoder().encode(JSON.stringify(block)).length;

      logger.log("render_gen_ui", "[render_gen_ui] rendered structured block", {
        event: "gen_ui_rendered",
        type: block.type,
        blockSizeBytes,
        hadPartialFailures: false,
        callIndex: callsThisTurn,
      });

      return { block };
    },
  });
}

/** A rendered question ends the model loop until the next user message. */
export function renderedGenUiChoice({
  steps,
}: {
  steps: ReadonlyArray<{ toolResults: ReadonlyArray<{ toolName: string; output: unknown }> }>;
}): boolean {
  return (
    steps
      .at(-1)
      ?.toolResults.some(
        ({ toolName, output }) =>
          toolName === RENDER_GEN_UI_TOOL_NAME &&
          peekGenUIBlockType(extractGenUIBlockFromToolOutput(output)) === "choice"
      ) ?? false
  );
}
