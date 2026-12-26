import { tool } from "ai";

import {
  ShowComposerLessonInputSchema,
  type ShowComposerLessonOutput,
} from "@/lib/schemas/composer-lessons";

/** Kept short: it rides along on every Chat and Arcadia turn. */
export const COMPOSER_LESSON_TOOL_INSTRUCTIONS =
  "When the user asks how to use the composer (sending vs a new line, web search or memory toggles, /btw, attaching a thread), call show_composer_lesson with the matching lesson and answer in one short sentence; the card lets them try it in place.";

/**
 * Re-shows a composer lesson on request. The result is a card in the chat; the lesson only runs
 * when the person presses Show me, never when the thread re-renders.
 */
export function createShowComposerLessonTool() {
  return tool({
    description:
      "Offer the user a hands-on lesson for one composer skill. Use only when they ask how to do it.",
    inputSchema: ShowComposerLessonInputSchema,
    execute: async ({ lesson }): Promise<ShowComposerLessonOutput> => ({
      kind: "composer-lesson",
      lessonId: lesson,
    }),
  });
}
