import { tool } from "ai";
import { z } from "zod";

import { createLogger } from "@/lib/logger";
import { GenUIBlockSchema, GenUIChatBlockSchema, type GenUIChatBlock } from "@/lib/schemas/gen-ui";
import { COMPOSITION_TOOL_GUIDANCE } from "@/lib/schemas/gen-ui/composition";

const logger = createLogger("lib/llm/gen-ui-tool.ts");

export const RENDER_GEN_UI_TOOL_NAME = "render_gen_ui";

export function createRenderGenUiTool({ allowComposition = false } = {}) {
  let callsThisTurn = 0;
  let firstBlock: GenUIChatBlock | null = null;

  return tool({
    description:
      // Which type to use, and when, lives in one place: the Structured UI section of the
      // system prompt (lib/system-prompt/gen-ui.ts). The schema carries the shapes.
      "Render one structured UI block in the chat thread, at most once per assistant turn, and only when its shape fits the answer better than prose. Pass it as `block`. Choose the type with the Structured UI instructions in the system prompt; use only the types they allow." +
      (allowComposition ? `\n${COMPOSITION_TOOL_GUIDANCE}` : ""),
    inputSchema: z.object({ block: allowComposition ? GenUIChatBlockSchema : GenUIBlockSchema }),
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
