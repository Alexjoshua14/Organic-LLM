import "server-only";

import type { StageCapture, StageRecallMemory } from "./knowledge";

import { STAGE_MAX_RECALL_ITEMS } from "./schema";
import { stageCaptureMemoryText } from "./knowledge";

import { addMemoryForUser, searchMemoriesForUser } from "@/lib/memory/operations";
import { memoryStillCurrent } from "@/lib/memory/lifecycle/authority";
import { createLogger } from "@/lib/logger";

const logger = createLogger("lib/stage/memory.ts");
const RECALL_TIMEOUT_MS = 8_000;

/** Long-term memory lookup for the Recall piece. Never fails a turn: no result is a valid answer. */
export async function recallStageMemories(
  ownerId: string,
  query: string,
  generation: number
): Promise<StageRecallMemory[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    if (!(await memoryStillCurrent(ownerId, { generation }))) return null;
    const result = await Promise.race([
      searchMemoriesForUser(ownerId, query.slice(0, 300), { limit: STAGE_MAX_RECALL_ITEMS }),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), RECALL_TIMEOUT_MS);
      }),
    ]);

    if (!result || result.error || !result.data) {
      logger.warn("recallStageMemories", "Recall unavailable");

      return null;
    }

    if (!(await memoryStillCurrent(ownerId, { generation }))) return null;

    return result.data.results.map((memory) => ({
      text: String(memory.memory ?? ""),
      at: typeof memory.createdAt === "string" ? memory.createdAt : null,
    }));
  } catch {
    logger.warn("recallStageMemories", "Recall failed");

    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Filed thoughts become memories too, so they can be recalled after leaving the stage. */
export async function rememberStageCaptures(
  ownerId: string,
  captures: StageCapture[],
  generation: number,
  sourceMessageId: string
) {
  if (!captures.length) return;
  try {
    if (!(await memoryStillCurrent(ownerId, { generation }))) return;
    const result = await addMemoryForUser(ownerId, {
      messages: [{ role: "user", content: stageCaptureMemoryText(captures) }],
      metadata: { source: "stage", kind: "capture" },
      infer: true,
      generation,
      sourceMessageId,
    });

    if (result.error) logger.warn("rememberStageCaptures", "Capture memory write failed");
  } catch {
    logger.warn("rememberStageCaptures", "Capture memory write failed");
  }
}
