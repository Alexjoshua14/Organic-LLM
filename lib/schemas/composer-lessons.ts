import { z } from "zod";

import { COMPOSER_LESSON_IDS } from "@/lib/onboarding/lessons";

/** Aion's tool for re-showing a composer lesson the person asked about. */
export const SHOW_COMPOSER_LESSON_TOOL_NAME = "show_composer_lesson";

export const ShowComposerLessonInputSchema = z.object({
  lesson: z
    .enum(COMPOSER_LESSON_IDS)
    .describe(
      "send-key: how to send vs add a line. search-memory: the web search and memory toggles. btw: /btw side questions. thread-reference: attaching another thread."
    ),
});

export type ShowComposerLessonInput = z.infer<typeof ShowComposerLessonInputSchema>;

/** What the chat renders: a card with Show me. Nothing starts until the person presses it. */
export const ShowComposerLessonOutputSchema = z.object({
  kind: z.literal("composer-lesson"),
  lessonId: z.enum(COMPOSER_LESSON_IDS),
});

export type ShowComposerLessonOutput = z.infer<typeof ShowComposerLessonOutputSchema>;
