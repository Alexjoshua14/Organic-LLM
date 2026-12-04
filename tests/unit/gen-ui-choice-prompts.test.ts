import { describe, expect, mock, test } from "bun:test";

import { FIXTURE_ANSWER_CARD, FIXTURE_CHOICE } from "@/lib/schemas/gen-ui/fixtures";
import { GEN_UI_CHOICE_GUIDANCE } from "@/lib/system-prompt/gen-ui";

mock.module("server-only", () => ({}));

const { appendMainChatPostToolSystemFragments } = await import("@/lib/api/chat-system-prompt");
const { compileChatTools } = await import("@/lib/llm/compile-chat-tools");
const { createRenderGenUiTool, renderedGenUiChoice } = await import("@/lib/llm/gen-ui-tool");
const { formatOrchestratorFragment } = await import(
  "@/lib/llm/subagents/orchestrator/format-orchestrator-fragment"
);

describe("choice prompts", () => {
  for (const experience of [undefined, "arcadia"] as const) {
    test(`offers choices in the ${experience ?? "main chat"} tool instructions and system prompt`, async () => {
      const { tools, toolInstructions } = await compileChatTools({
        useMemory: false,
        useSearch: false,
        sbUserId: "synthetic-user",
        ergonConnection: Promise.resolve(null),
        experience,
      });
      const tool = tools.render_gen_ui;
      const system = appendMainChatPostToolSystemFragments({
        systemPromptForRequest: "Base",
        hasTools: true,
        toolInstructions,
        speechFriendly: false,
        experience,
      });

      expect(tool?.description).toContain(GEN_UI_CHOICE_GUIDANCE);
      expect(system).toContain(GEN_UI_CHOICE_GUIDANCE);
      expect(system).toContain("Keep open-ended questions in prose.");
    });
  }

  test("the orchestrator surfaces worker questions and pauses confirmation-dependent dispatch", () => {
    const fragment = formatOrchestratorFragment({
      snapshots: [],
      autonomous: false,
      autonomousRemaining: null,
    });

    expect(fragment).toContain(GEN_UI_CHOICE_GUIDANCE);
    expect(fragment).toContain("a subagent's question");
    expect(fragment).toContain("Pause any dispatch");
  });

  test("main chat's choice-only schema and Delphi's display schema retain their separate scopes", () => {
    expect(
      createRenderGenUiTool("choice-only").inputSchema.safeParse({ block: FIXTURE_CHOICE }).success
    ).toBe(true);
    expect(
      createRenderGenUiTool("choice-only").inputSchema.safeParse({ block: FIXTURE_ANSWER_CARD })
        .success
    ).toBe(false);
    expect(
      createRenderGenUiTool("display-only").inputSchema.safeParse({ block: FIXTURE_CHOICE }).success
    ).toBe(false);
  });

  test("the choice tool keeps a valid summary prefix and discards an invalid one", async () => {
    const tool = createRenderGenUiTool("choice-only");
    const input = tool.inputSchema.safeParse({
      block: { ...FIXTURE_CHOICE, summaryPrefix: "Getting ready to" },
    });

    expect(input.success).toBe(true);
    if (!input.success) throw input.error;
    const output = await tool.execute!(input.data, { toolCallId: "choice", messages: [] });

    expect(output).toMatchObject({ block: { summaryPrefix: "Getting ready to" } });
    const invalid = tool.inputSchema.safeParse({
      block: { ...FIXTURE_CHOICE, summaryPrefix: "First line\nSecond line" },
    });

    expect(invalid.success).toBe(true);
    if (!invalid.success) throw invalid.error;

    expect(invalid.data.block).toMatchObject({ type: "choice", summaryPrefix: undefined });
  });

  test("only the choice tool result stops the chat loop", async () => {
    const tool = createRenderGenUiTool();
    const output = await tool.execute!(
      { block: FIXTURE_CHOICE },
      { toolCallId: "choice", messages: [] }
    );
    const step = (toolName: string, output: unknown) => ({ toolResults: [{ toolName, output }] });

    expect(renderedGenUiChoice({ steps: [step("render_gen_ui", output)] })).toBe(true);
    expect(renderedGenUiChoice({ steps: [step("another_tool", output)] })).toBe(false);
    expect(
      renderedGenUiChoice({ steps: [step("render_gen_ui", { block: FIXTURE_ANSWER_CARD })] })
    ).toBe(false);
  });
});
