import type { StrataSectionKey } from "@/lib/schemas/strata";

export type ActionStatusState = "idle" | "loading" | "completed" | "error";

export type StrataMainTab = "source" | "synthesis" | "work" | "settings";

export type SourceSaveState = "idle" | "saving" | "saved" | "error";

export type SourceDocLayout = "raw" | "refined" | "split";

export type StrataIngestMode = "web" | "url" | "files" | "paste";

/** What was last typed or pasted into an import field and not added yet. */
export type StrataImportDraft = { mode: StrataIngestMode; value: string };

export function getSectionLabels(): Record<StrataSectionKey, { title: string; subtitle: string }> {
  return {
    raw_text: {
      title: "Raw Text",
      subtitle: "Your source input. AI does not rewrite this section.",
    },
    refined_text: {
      title: "Refined Text",
      subtitle: "Near 1:1 cleanup from Raw Text with formatting consistency.",
    },
    elaborated: {
      title: "Elaborated",
      subtitle: "Expanded representation using the refined content.",
    },
    design_instructions: {
      title: "Structure and style",
      subtitle: "Guide the layout, headings and visual structure of the draft.",
    },
    ai_instructions: {
      title: "Voice and approach",
      subtitle: "Tell Strata what to emphasize and how to write.",
    },
  };
}
