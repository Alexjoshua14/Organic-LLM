import { z } from "zod";

export const SpeakToolNameSchema = z.enum([
  "read_ergon",
  "stage_turn",
  "read_stage",
  "update_display_text",
  "show_copyable_text",
  "render_gen_ui",
  "refresh_component",
  "upsert_ui_state",
  "show_web_preview",
  "search_memories",
  "update_thread_title",
  "summarize_thread",
]);

export type SpeakToolName = z.infer<typeof SpeakToolNameSchema>;
