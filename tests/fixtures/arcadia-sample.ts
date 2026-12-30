import type { UIMessage } from "ai";

const PARAGRAPH =
  "Sunlight bends as it enters a raindrop, reflects off the back, and bends again on the way out. Each color leaves at its own angle, so each drop sends one color to your eye.";

/** A long working thread: prose, lists, a table and code in every reply. */
export const LONG_REPLY = [
  "## How sunlight and raindrops create a rainbow",
  ...Array.from({ length: 5 }, () => PARAGRAPH),
  "### What each drop does",
  ...Array.from(
    { length: 8 },
    (_, i) => `${i + 1}. **Step ${i + 1}** bends \`light\` by a small, *fixed* angle.`
  ),
  "\n| Color | Angle | Band |\n|---|---|---|\n| Red | 42 | Outer |\n| Green | 41 | Middle |\n| Violet | 40 | Inner |",
  "```ts\nexport function angle(color: string) {\n  const angles: Record<string, number> = { red: 42, violet: 40 };\n\n  return angles[color] ?? 41;\n}\n```",
  PARAGRAPH,
].join("\n\n");

/** The budget part a reply is saved with, so every section of the card has content to scroll. */
const contextBudget = {
  modelId: "anthropic/claude-sonnet-5.6",
  contextWindowTokens: 1_000_000,
  reservedOutputTokens: 8_000,
  inputBudgetTokens: 992_000,
  nextSubmitTokens: 18_800,
  remainingInputTokens: 973_200,
  fillRatio: 0.019,
  contextMessageLimit: 50,
  packedMessageCount: 3,
  totalThreadMessages: 4,
  includesRollingSummary: false,
  segments: [
    { id: "conversation", label: "Conversation", tokens: 1_800, color: "var(--primary)" },
    { id: "system", label: "System prompt", tokens: 17_000, color: "var(--border)" },
  ],
  activeToolNames: ["web_search", "search_memories", "delegate_to_model"],
  lastTurn: {
    inputTokens: 18_800,
    memoryTokens: 0,
    memoriesInjected: 0,
    contextMessageIds: ["user-0", "reply-0"],
    usage: {
      inputTokens: 18_900,
      cachedInputTokens: 12_000,
      cacheWriteTokens: 1_200,
      outputTokens: 800,
      costUsd: 0.0284,
      costSource: "gateway",
      modelCalls: 1,
      complete: true,
    },
  },
};

/** Generate complete turns before the measured path. The database and browser use the same data. */
export function arcadiaMessages(turns: number, paste = false, long = false): UIMessage[] {
  function question(turn: number) {
    const title = `How does a rainbow form? Part ${turn + 1}`;

    if (!paste || turn !== turns - 2) return title;

    // A large paste within the most recent page, including a blank line inside a fence.
    return [
      title,
      "~~~text\nRed light\n\nViolet light\n~~~",
      ...Array.from(
        { length: 240 },
        (_, i) => `## Sample ${i + 1}\n\n**Observation** — ${PARAGRAPH}`
      ),
      "End of the [observations](https://example.org/optics).",
    ].join("\n\n");
  }

  function answer(turn: number) {
    if (long) return LONG_REPLY;

    const heading = "## How sunlight and raindrops create a rainbow";

    // Keep a rich reply beside the paste so this case exercises the full Markdown renderer.
    if (paste && turn === turns - 2) {
      return [
        heading,
        PARAGRAPH,
        "1. **Refraction** bends the rays.\n2. Light reflects inside the drop.\n3. The colors separate as the rays leave.",
        "Color | Position\n---|---\nRed | Outer edge\nViolet | Inner edge",
        "See the [optics example](https://example.org/optics).",
      ].join("\n\n");
    }

    return `${heading}\n\n${`${PARAGRAPH}\n\n`.repeat(4)}`;
  }

  return Array.from({ length: turns }, (_, turn): UIMessage[] => [
    {
      id: `user-${turn}`,
      role: "user",
      parts: [{ type: "text", text: question(turn) }],
    },
    {
      id: `reply-${turn}`,
      role: "assistant",
      parts: [
        {
          type: "text",
          text: answer(turn),
        },
        { type: "data-context-budget", id: "context-budget", data: contextBudget } as never,
      ],
    },
  ]).flat();
}
