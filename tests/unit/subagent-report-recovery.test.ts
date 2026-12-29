import type { UIMessage } from "ai";
import type { GatewayRequest } from "../helpers/claude-gateway";

import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  callsTool,
  claudeRefusal,
  installClaudeGateway,
  says,
  thinking,
} from "../helpers/claude-gateway";
import { mockAllowedWorkerBudget } from "../helpers/llm-budget";
import { runAssignment } from "../helpers/subagent-run";
import { models } from "@/lib/schemas/chat-models";

const restoreBudget = mockAllowedWorkerBudget();
const REPORT = "The notes agree on one dependency.";
const readItem = (index = 0) => callsTool("read_context_item", { itemId: `item-${index}` });
let gateway: ReturnType<typeof installClaudeGateway>;

beforeEach(() => {
  gateway = installClaudeGateway();
});
afterEach(() => gateway.restore());
afterAll(() => restoreBudget());

const systemOf = (request: GatewayRequest) =>
  request.prompt.filter((message) => message.role === "system");
const partTypes = (request: GatewayRequest) =>
  request.prompt.flatMap(({ content }) =>
    typeof content === "string" ? ["text"] : content.map((part) => part.type)
  );

/** The report request must be a turn Claude accepts, over the same instructions and tools. */
function expectReportRequest(items: string[]) {
  const [first] = gateway.requests;
  const last = gateway.requests.at(-1)!;

  expect(claudeRefusal(last)).toBeNull();
  expect(last.toolChoice).toEqual({ type: "none" });
  expect(last.tools).toEqual(first!.tools);
  expect(systemOf(last)).toEqual(systemOf(first!));
  expect(last.prompt.at(-1)).toMatchObject({
    role: "user",
    content: [{ type: "text", text: expect.stringContaining("Return the requested report now") }],
  });
  expect(partTypes(last)).not.toContain("reasoning");
  for (const text of items) expect(JSON.stringify(last.prompt)).toContain(text);
}

describe("report recovery through the real worker, SDK and Gateway client", () => {
  // Each way a run can stop after its tools without saying anything.
  for (const [name, ending] of [
    ["thinking only", [thinking]],
    ["thinking, then blank text", [thinking, says("\n")]],
    ["nothing at all", []],
    ["an invisible character", [thinking, says("\u200b")]],
    ["the old placeholder sentence", [says("I finished without anything to report.")]],
  ] as const) {
    test(`a last step with ${name} still gets its report`, async () => {
      gateway.script.push(
        [thinking, readItem(0)],
        [thinking, says("Checking the second note."), readItem(1)],
        [...ending],
        [thinking, says(REPORT)]
      );
      const run = await runAssignment({ items: ["Alpha evidence.", "Beta evidence."] });

      expect(run).toMatchObject({ text: REPORT, failed: false, states: ["working", "done"] });
      expect(run.result.completed).toBe(true);
      expect(gateway.requests).toHaveLength(4);
      expectReportRequest(["Alpha evidence.", "Beta evidence.", "Checking the second note."]);
    });
  }

  test("parallel calls and an earlier exchange reach the report with every result", async () => {
    const history = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "Earlier question." }] },
      { id: "a1", role: "assistant", parts: [{ type: "text", text: "Earlier answer." }] },
    ] as UIMessage[];

    gateway.script.push([thinking, readItem(0), readItem(1)], [thinking], [says(REPORT)]);
    const run = await runAssignment({ history, items: ["Alpha evidence.", "Beta evidence."] });

    expect(run.text).toBe(REPORT);
    expectReportRequest(["Alpha evidence.", "Beta evidence.", "Earlier answer."]);
  });

  test("evidence over the input limit is compacted before the request to report", async () => {
    gateway.restore();
    gateway = installClaudeGateway("structure");
    const big = Array.from({ length: 1_300 }, (_, index) => index * 7_919).join(" ");

    gateway.script.push(
      ...Array.from({ length: 3 }, () => [
        thinking,
        ...Array.from({ length: 10 }, () => readItem()),
      ]),
      [thinking],
      [says(REPORT)]
    );
    const run = await runAssignment({ items: [big] });
    const last = gateway.requests.at(-1)!;

    expect(run.text).toBe(REPORT);
    expect(gateway.requests).toHaveLength(5);
    expect(JSON.stringify(last.prompt)).toContain("compacted to stay within the token budget");
    expect(partTypes(last).filter((type) => type === "tool-result")).toHaveLength(30);
    expectReportRequest([]);
  });

  test("a saved reply that ends in thinking can't stop later runs", async () => {
    const saved = {
      type: "reasoning",
      text: "Old.",
      providerMetadata: { anthropic: { signature: "old" } },
    };
    const history = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "Earlier question." }] },
      { id: "a1", role: "assistant", parts: [saved] },
      { id: "u2", role: "user", parts: [{ type: "text", text: "Next question." }] },
      { id: "a2", role: "assistant", parts: [{ type: "text", text: "Earlier answer." }, saved] },
    ] as UIMessage[];

    gateway.script.push([thinking, readItem()], [thinking], [says(REPORT)]);
    const run = await runAssignment({ history, items: ["Alpha evidence."] });

    expect(run.text).toBe(REPORT);
    expect(partTypes(gateway.requests[0]!)).not.toContain("reasoning");
    expectReportRequest(["Earlier answer.", "Alpha evidence."]);
  });

  test("a reply with text is the report and starts no second request", async () => {
    gateway.script.push([thinking, readItem()], [thinking, says(REPORT)]);
    const run = await runAssignment({ items: ["Alpha evidence."] });

    expect(run.text).toBe(REPORT);
    expect(gateway.requests).toHaveLength(2);
  });

  test("another provider's reasoning stays with the call it belongs to", async () => {
    gateway.restore();
    gateway = installClaudeGateway("none");
    gateway.script.push([thinking, readItem()], [thinking], [says(REPORT)]);
    const run = await runAssignment({
      modelId: models.openai.terra.id,
      items: ["Alpha evidence."],
    });
    const last = gateway.requests.at(-1)!;

    expect(run.text).toBe(REPORT);
    expect(partTypes(last).filter((type) => type === "reasoning")).toHaveLength(1);
    expect(partTypes(last).indexOf("reasoning") + 1).toBe(partTypes(last).indexOf("tool-call"));
    expect(last.prompt.at(-1)!.role).toBe("user");
  });
});

describe("a report that can't be produced", () => {
  for (const [name, ending, message] of [
    ["is cut off", { finish: "length", content: [says("The notes")] }, "interrupted"],
    ["is empty again", [thinking], "no report"],
    ["asks for another tool", [readItem()], "tool choice was none"],
  ] as const) {
    test(`says so when the second reply ${name}`, async () => {
      gateway.script.push([thinking, readItem()], [thinking], ending as never);
      const run = await runAssignment({ items: ["Alpha evidence."] });

      expect(run.text).toContain("I couldn't finish this:");
      expect(run.text).toContain(message);
      expect(run).toMatchObject({ failed: true, states: ["working", "blocked"] });
      expect(run.result.completed).toBe(false);
      expect(gateway.requests).toHaveLength(3);
    });
  }

  test("a refused report request names the step that failed and isn't retried", async () => {
    gateway.script.push([thinking, readItem()], [thinking]);
    const run = await runAssignment({ items: ["Alpha evidence."] });

    expect(run.text).toContain("The tools finished, but the report request failed:");
    expect(run).toMatchObject({ failed: true, states: ["working", "blocked"] });
    expect(gateway.requests).toHaveLength(3);
  });
});

describe("a reply cut off at its output limit", () => {
  const cutOff = (text: string) => ({ finish: "length", content: [thinking, says(text)] }) as never;
  const finishOf = (run: Awaited<ReturnType<typeof runAssignment>>) =>
    run.saved.at(-1)?.metadata as { finishReason?: string };

  test("is asked for once more, shorter, and the orchestrator learns why", async () => {
    gateway.script.push([thinking, readItem()], cutOff("The notes agr"), [says(REPORT)]);
    const run = await runAssignment({ items: ["Alpha evidence."] });

    expect(run).toMatchObject({ text: REPORT, failed: false, states: ["working", "done"] });
    expect(finishOf(run).finishReason).toBe("output_limit");
    expect(gateway.requests).toHaveLength(3);
    expectReportRequest(["Alpha evidence.", "The notes agr"]);
  });

  test("never throws the draft away when the shorter report fails too", async () => {
    gateway.script.push(cutOff("First draft."), cutOff("Second draft."));
    const run = await runAssignment();

    expect(run.text).toContain("I couldn't finish this:");
    expect(run.text).toContain("Unfinished draft:\n\nSecond draft.");
    expect(run).toMatchObject({ failed: true, states: ["working", "blocked"] });
    expect(finishOf(run).finishReason).toBe("output_limit");
  });

  test("keeps the first draft when the second request is refused", async () => {
    gateway.script.push(cutOff("First draft."));
    const run = await runAssignment();

    expect(run.text).toContain("the request for a shorter one failed");
    expect(run.text).toContain("First draft.");
    expect(finishOf(run).finishReason).toBe("output_limit");
  });
});

describe("a run that is out of time", () => {
  const realTimeout = AbortSignal.timeout;
  let work: AbortController;

  beforeEach(() => {
    work = new AbortController();
    AbortSignal.timeout = (ms) =>
      ms === 180_000 ? work.signal : realTimeout.call(AbortSignal, ms);
  });
  afterEach(() => {
    AbortSignal.timeout = realTimeout;
  });
  const timeOut = () => work.abort(new DOMException("Timed out.", "TimeoutError"));
  /** Time runs out while the model is answering the nth request. */
  const timeOutDuring = (nth: number) => {
    const next = gateway.script.shift.bind(gateway.script);

    gateway.script.shift = () => {
      if (gateway.requests.length !== nth) return next();
      timeOut();
      throw work.signal.reason;
    };
  };

  test("reports from what it had when a model call is stopped", async () => {
    gateway.script.push([thinking, readItem()], [says(REPORT)]);
    timeOutDuring(2);
    const run = await runAssignment({ items: ["Alpha evidence."] });

    expect(run).toMatchObject({ text: REPORT, failed: false, states: ["working", "done"] });
    expect(run.saved.at(-1)?.metadata).toMatchObject({ finishReason: "time_limit" });
    expect(gateway.requests).toHaveLength(3);
    expectReportRequest(["Alpha evidence.", "time for this assignment is up"]);
  });

  test("still answers when no tool had run yet", async () => {
    gateway.script.push([says(REPORT)]);
    timeOutDuring(1);
    const run = await runAssignment();

    expect(run).toMatchObject({ text: REPORT, failed: false });
    expect(run.saved.at(-1)?.metadata).toMatchObject({ finishReason: "time_limit" });
  });

  test("waits for a running tool, so its result is in the report", async () => {
    gateway.script.push([thinking, readItem()], [says(REPORT)]);
    const run = await runAssignment({
      items: ["Alpha evidence."],
      onActivity: ({ calls }) => {
        if (calls.length > 0 && !work.signal.aborted) timeOut();
      },
    });

    expect(run).toMatchObject({ text: REPORT, failed: false });
    expect(gateway.requests).toHaveLength(2);
    expectReportRequest(["Alpha evidence."]);
  });

  test("is blocked, with the limit named, when that report fails too", async () => {
    gateway.script.push([thinking, readItem()]);
    timeOutDuring(2);
    const run = await runAssignment({ items: ["Alpha evidence."] });

    expect(run.text).toContain("ran out of time, and the report request failed");
    expect(run).toMatchObject({ failed: true, states: ["working", "blocked"] });
    expect(run.saved.at(-1)?.metadata).toMatchObject({ finishReason: "time_limit" });
  });
});

test("the stand-in endpoint refuses the request that failed in production", () => {
  const prompt = [
    { role: "user", content: [{ type: "text", text: "Goal." }] },
    { role: "assistant", content: [{ type: "tool-call", toolCallId: "a" }] },
    { role: "tool", content: [{ type: "tool-result", toolCallId: "a" }] },
    { role: "assistant", content: [{ type: "tool-call", toolCallId: "b" }] },
    { role: "tool", content: [{ type: "tool-result", toolCallId: "b" }] },
    { role: "assistant", content: [{ type: "reasoning", text: "" }] },
  ];

  expect(claudeRefusal({ prompt })).toBe(
    "messages.5: The final block in an assistant message cannot be `thinking`."
  );
  expect(claudeRefusal({ prompt: prompt.slice(0, 5) })).toBeNull();
  expect(claudeRefusal({ prompt: prompt.slice(0, 4) })).toContain("without tool_result");
});
