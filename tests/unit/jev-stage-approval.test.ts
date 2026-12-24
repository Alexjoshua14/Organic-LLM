import { describe, expect, test } from "bun:test";
import { generateText, tool, type ModelMessage } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { z } from "zod";

import { createJevApprovalPolicy, JEV_READ_APPROVAL_USD } from "@/lib/jev-stage/approval-policy";
import { isErgonAgentReadTool } from "@/lib/llm/ergon-read-tools";
import { JevApprovalDecisionSchema } from "@/lib/jev-stage/approval-schema";

describe("Jev Stage approval policy", () => {
  test("allows an explicit update to a named Ergon ticket", () => {
    const policy = createJevApprovalPolicy(
      "anthropic/claude-opus-5.5",
      "Move COA-123 to In Review."
    );

    expect(policy("ergon_save_issue", { id: "COA-123", state: "In Review" }, true)).toBeNull();
    expect(policy("ergon_save_issue", { id: "COA-987", state: "In Review" }, true)).not.toBeNull();
  });

  test.each([
    "What would happen after I move COA-123 to In Review?",
    "Could you explain how to move COA-123 to In Review?",
    "Could you update me on whether I can move COA-123 to In Review?",
    "Update me on COA-123 moving to In Review.",
    "Would you move COA-123 to In Review in my shoes?",
    "Move COA-123 to In Review is only an example.",
    "Move COA-123 to In Review after the tests pass.",
    "Can I move COA-123 to In Review",
    "I might move COA-123 to In Review.",
    "“Move COA-123 to In Review” is an example command.",
    "Move COA-123 to In Review?",
    "Move COA-123 to In Review once the build passes.",
    "Could you move COA-123 to In Review or is it blocked?",
  ])("requires approval for an ambiguous or informational request: %s", (message) => {
    const policy = createJevApprovalPolicy("openai/gpt-5-mini", message);

    expect(policy("ergon_save_issue", { id: "COA-123", state: "In Review" }, true)).toMatchObject({
      estimatedUsd: null,
    });
  });

  test.each([
    "Please move COA-123 to In Review.",
    "Could you please move COA-123 to In Review?",
    "Can you move COA-123 to In Review?",
    "Jev, please mark COA-123 as In Review.",
    "Please can you set the status of COA-123 to In Review?",
    'Change COA-123\'s status to "In Review".',
    "I'd like you to move ticket COA-123 to In Review.",
  ])("allows a direct request to change the named ticket: %s", (message) => {
    const policy = createJevApprovalPolicy("openai/gpt-5-mini", message);

    expect(policy("ergon_save_issue", { id: "COA-123", state: "In Review" }, true)).toBeNull();
  });

  test("a quoted action cannot authorize a different write", () => {
    const policy = createJevApprovalPolicy(
      "openai/gpt-5-mini",
      'Post "Move COA-123 to In Review" on COA-123.'
    );

    expect(policy("ergon_save_issue", { id: "COA-123", state: "In Review" }, true)).not.toBeNull();
    expect(
      policy("ergon_save_comment", { issueId: "COA-123", body: "Move COA-123 to In Review" }, true)
    ).toBeNull();
  });

  test("naming a state in a title change is not a request to move the issue", () => {
    const policy = createJevApprovalPolicy(
      "openai/gpt-5-mini",
      "Set the title of COA-123 to In Review."
    );

    expect(policy("ergon_save_issue", { id: "COA-123", state: "In Review" }, true)).not.toBeNull();
    expect(policy("ergon_save_issue", { id: "COA-123", title: "In Review" }, true)).toBeNull();
  });

  test("questions about a comment or a new issue also require approval", () => {
    const comment = createJevApprovalPolicy(
      "openai/gpt-5-mini",
      "What happens when I post Ready on COA-123?"
    );
    const issue = createJevApprovalPolicy(
      "openai/gpt-5-mini",
      "Can I create an Ergon ticket titled Example?"
    );

    expect(
      comment("ergon_save_comment", { issueId: "COA-123", body: "Ready" }, true)
    ).not.toBeNull();
    expect(issue("ergon_save_issue", { title: "Example" }, true)).not.toBeNull();
  });

  test("requires approval for negated, inferred and destructive writes", () => {
    const denied = createJevApprovalPolicy("openai/gpt-5-mini", "Don't move COA-123 to In Review.");
    const inferred = createJevApprovalPolicy("openai/gpt-5-mini", "What's in COA-123?");
    const explicit = createJevApprovalPolicy(
      "openai/gpt-5-mini",
      "Remove the recipe from this event."
    );

    expect(denied("ergon_save_issue", { id: "COA-123", state: "In Review" }, true)).not.toBeNull();
    expect(
      inferred("ergon_save_issue", { id: "COA-123", state: "In Review" }, true)
    ).not.toBeNull();
    expect(explicit("mise_plan", { command: { type: "REMOVE_RECIPE" } }, true)).not.toBeNull();
  });

  test("requires the exact issue ID and checks conditional or negated intent", () => {
    const wrongIssue = createJevApprovalPolicy("openai/gpt-5-mini", "Move COA-123 to In Review.");
    const negative = createJevApprovalPolicy(
      "openai/gpt-5-mini",
      "Don’t move COA-123 to In Review."
    );
    const conditional = createJevApprovalPolicy(
      "openai/gpt-5-mini",
      "Move COA-123 to In Review if the build passed."
    );
    const ambiguous = createJevApprovalPolicy(
      "openai/gpt-5-mini",
      "Move COA-123 to In Review and check COA-12."
    );
    const recipe = createJevApprovalPolicy(
      "openai/gpt-5-mini",
      "Save Mushroom Tart to my recipe library."
    );
    const update = { id: "COA-123", state: "In Review" };

    expect(wrongIssue("ergon_save_issue", { ...update, id: "COA-12" }, true)).not.toBeNull();
    expect(
      wrongIssue("ergon_save_comment", { issueId: "COA-12", body: "In Review" }, true)
    ).not.toBeNull();
    expect(negative("ergon_save_issue", update, true)).not.toBeNull();
    expect(conditional("ergon_save_issue", update, true)).not.toBeNull();
    expect(ambiguous("ergon_save_issue", update, true)).not.toBeNull();
    expect(
      recipe("prep_plan", { command: "UPSERT_RECIPE", recipe: { title: "Mushroom Tart" } }, true)
    ).not.toBeNull();
  });

  test("allows an explicit create and accumulates estimated reads within one request", () => {
    const policy = createJevApprovalPolicy(
      "anthropic/claude-opus-5.5",
      "Create a rabbit hole about caves."
    );

    expect(policy("create_rabbit_hole", { query: "How do caves form?" }, true)).toBeNull();
    expect(policy("read_strata_page", { pageId: "example" }, true)).toBeNull();
    const requests = Array.from({ length: 20 }, () =>
      policy("read_strata_page", { pageId: "example" }, true)
    );
    const firstPrompt = requests.find((request) => request !== null);

    expect(firstPrompt?.estimatedUsd).toBeGreaterThan(0.5);
    expect(
      createJevApprovalPolicy("anthropic/claude-opus-5.5", "Read Strata")(
        "read_strata_page",
        { pageId: "example" },
        true
      )
    ).toBeNull();
  });

  test("Ergon reads from Stage's own tools count toward the request's read budget", () => {
    const policy = createJevApprovalPolicy("anthropic/claude-opus-5.5", "What is open on COA-123?");
    const reads = ["search_ergon_tickets", "ergon_list_reminders", "ergon_resume_checkpoint"];
    const requests = Array.from({ length: 30 }, (_, index) =>
      policy(reads[index % reads.length]!, { issue: "COA-123" }, false)
    );
    const firstPrompt = requests.findIndex((request) => request !== null);

    expect(requests.slice(0, reads.length)).toEqual([null, null, null]);
    expect(firstPrompt).toBeGreaterThan(0);
    expect(requests[firstPrompt]?.estimatedUsd).toBeGreaterThan(JEV_READ_APPROVAL_USD);
  });

  test("Ergon writes still need review once the routine write is used", () => {
    const policy = createJevApprovalPolicy("openai/gpt-5-mini", "Move COA-123 to In Review.");
    const update = { id: "COA-123", state: "In Review" };

    expect(policy("ergon_save_issue", update, true)).toBeNull();
    expect(policy("ergon_save_issue", update, true)).not.toBeNull();
    expect(policy("ergon_save_comment", { issueId: "COA-123", body: "Done" }, true)).not.toBeNull();
  });

  test("Stage-dispatched specialists keep Ergon reads and lose Ergon writes", () => {
    expect(isErgonAgentReadTool("ergon_get_issue")).toBe(true);
    expect(isErgonAgentReadTool("ergon_resume_checkpoint")).toBe(true);
    for (const write of ["ergon_save_issue", "ergon_save_comment", "ergon_start_agent_run"])
      expect(isErgonAgentReadTool(write)).toBe(false);
  });

  test("accepts only a decision and optional note from the client", () => {
    const decision = {
      action: "decide-approval",
      id: "sample",
      approved: true,
      note: "Mention the deadline",
    };

    expect(JevApprovalDecisionSchema.safeParse(decision).success).toBe(true);
    expect(JevApprovalDecisionSchema.safeParse({ ...decision, input: {} }).success).toBe(false);
  });
});

test("AI SDK resumes the captured call once using its stored arguments", async () => {
  const result = {
    content: [{ type: "text" as const, text: "Confirmed." }],
    finishReason: { unified: "stop" as const, raw: undefined },
    usage: {
      inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 2, text: 2, reasoning: 0 },
    },
    warnings: [],
  };
  const model = new MockLanguageModelV4({ doGenerate: result });
  const executed: string[] = [];
  const tools = {
    save: tool({
      inputSchema: z.object({ target: z.string() }),
      execute: async ({ target }) => {
        executed.push(target);
        return { ok: true };
      },
    }),
  };
  const messages: ModelMessage[] = [
    { role: "user", content: "Update the draft." },
    {
      role: "assistant",
      content: [
        { type: "tool-call", toolName: "save", toolCallId: "call-1", input: { target: "draft" } },
        { type: "tool-approval-request", approvalId: "approval-1", toolCallId: "call-1" },
      ],
    },
  ];
  for (const approved of [false, true]) {
    await generateText({
      model,
      tools,
      activeTools: [],
      toolChoice: "none",
      messages: [
        ...messages,
        {
          role: "tool",
          content: [
            {
              type: "tool-approval-response",
              approvalId: "approval-1",
              approved,
              reason: "Optional context",
            },
          ],
        },
      ],
    });
    expect(executed).toEqual(approved ? ["draft"] : []);
  }
});
