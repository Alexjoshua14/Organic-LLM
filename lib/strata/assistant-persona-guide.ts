/**
 * Strata page assistant — persona guide sections (TOC + markdown bodies stay in sync).
 */
export type StrataAssistantPersonaGuideLevel = 1 | 2 | 3;

export type StrataAssistantPersonaGuideSection = {
  /** Stable DOM id for scroll targets / TOC */
  id: string;
  level: StrataAssistantPersonaGuideLevel;
  title: string;
  /** Short markdown fragment rendered with ChatMessageMarkdown */
  bodyMarkdown: string;
};

export const STRATA_ASSISTANT_PERSONA_GUIDE_SECTIONS: StrataAssistantPersonaGuideSection[] = [
  {
    id: "strata-persona-guide-overview",
    level: 1,
    title: "What persona affects",
    bodyMarkdown: [
      "A persona shapes the tone and subject knowledge of each reply. The assistant can use your sources, refined draft and synthesis as context.",
      "",
      "Choosing a different assistant in **Settings** resets the default model and tool switches. You can change the switches individually and pick another model in the chat.",
    ].join("\n"),
  },
  {
    id: "strata-persona-guide-not",
    level: 2,
    title: "Your writing",
    bodyMarkdown:
      "Switching assistants keeps your chat history and your writing intact. Edit the originals in **Sources**. Choose **Generate** for the first draft, then **Update** to refine it or replace the synthesis.",
  },
  {
    id: "strata-persona-guide-inspect",
    level: 2,
    title: "Inspect a persona",
    bodyMarkdown:
      "Use **Inspect** in Settings to see the selected assistant’s instructions, model and tools. Right-click another assistant to inspect it without changing your selection. Both views let you copy the configuration as JSON.",
  },
  {
    id: "strata-persona-guide-tips",
    level: 3,
    title: "Choosing a voice",
    bodyMarkdown:
      "Try **Prometheus** for systems and code, **Spark** for finance, **Remy** for food and **Aion** for a general perspective.",
  },
];
