import { expect, test } from "bun:test";

import type { WorkCall, RunCall } from "@/lib/strata/work/run-assistance";
import { runWorkAssistance } from "@/lib/strata/work/run-assistance";
import {
  WorkRequestSchema,
  shouldSplitReadings,
  workModel,
  proposalDraft,
  type WorkRequest,
  type Proposal,
} from "@/lib/strata/work/assistance";
import { models } from "@/lib/schemas/chat-models";
import { callUsage } from "@/lib/strata/work/gateway";

const input: WorkRequest = {
  pageId: crypto.randomUUID(),
  prompt: "Review this only",
  effort: "low",
  modelId: models.openai.sol.id,
  passages: [
    { kind: "note", text: "Add water." },
    { kind: "web", text: "Use unsalted stock." },
  ],
  route: "parallel",
  freshReader: true,
  direction: "A private aim",
  observation: "Salty for me",
  artifact: {
    kind: "recipe",
    recipe: {
      title: "Private working title",
      steps: ["Taste"],
      ingredients: [{ name: "stock" }],
      notes: "My note",
    },
  },
};

const proposal: Proposal = {
  response: "Compare two sips.",
  note: null,
  recipe: null,
  study: null,
  evidence: [
    { passage: 1, quote: "Add water.", note: "Original words." },
    { passage: 1, quote: "Use unsalted stock.", note: "Wrong source." },
    { passage: 2, quote: "Invented.", note: "False." },
  ],
  unresolved: [],
};

test("scouts start independently, quotations are checked against their own passage, and the fresh reader never primes the lead", async () => {
  const calls: WorkCall[] = [];
  let resume!: () => void;
  const wait = new Promise<void>((r) => {
    resume = r;
  });
  const execute: RunCall = async (job) => {
    calls.push(job);
    if (job.role === "lead") return proposal;
    await wait;
    if (job.role === "reader") return { reaction: "I noticed a gap.", question: "Which stock?" };
    return { quotes: [{ quote: "Add water.", note: "A hint" }], limitation: "" };
  };
  const answer = runWorkAssistance(input, execute, new AbortController().signal);
  expect(calls.map((c) => c.role)).toEqual(["scout", "scout", "reader"]);
  expect(calls[0]!.prompt).toContain("Add water.");
  expect(calls[0]!.prompt).not.toContain("unsalted");
  expect(calls[1]!.prompt).not.toContain("Add water.");
  expect(calls[2]!.prompt).toContain("Taste");
  for (const call of calls) {
    for (const secret of [
      "My note",
      "A private aim",
      "Review this only",
      "Private working title",
      "Salty for me",
      input.pageId,
    ]) {
      expect(call.prompt).not.toContain(secret);
    }
  }
  resume();
  const result = await answer;
  expect(calls[3]!.prompt).toContain("A private aim");
  expect(calls[3]!.prompt).not.toContain("I noticed a gap");
  expect(result.reader?.reaction).toBe("I noticed a gap.");
  expect(result.readings[1]!.quotes).toEqual([]);
  expect(result.proposal.evidence).toEqual([proposal.evidence[0]]);
  expect(result.warnings).toHaveLength(2);
  expect(proposalDraft(result.proposal, ["a", "b"])).toBeNull();
});

test("a failed scout has unknown cost and never removes the original evidence from the lead", async () => {
  const outcome = await runWorkAssistance(
    { ...input, freshReader: false },
    async (job) => {
      if (job.role === "scout") throw new Error("private content");
      expect(job.prompt).toContain("Add water.");
      expect(job.prompt).toContain("Use unsalted stock.");
      return proposal;
    },
    new AbortController().signal
  );
  expect(outcome.calls[0]).toMatchObject({ ok: false, basis: "unavailable", costUsd: null });
  expect(JSON.stringify(outcome)).not.toContain("private content");
});

test("stop, a changed budget or a withheld ledger receipt prevents a follow-up call", async () => {
  const controller = new AbortController();
  const roles: string[] = [];
  await expect(
    runWorkAssistance(
      input,
      async (job) => {
        roles.push(job.role);
        if (job.role === "reader") controller.abort();
        return { quotes: [], limitation: "" };
      },
      controller.signal
    )
  ).rejects.toThrow();
  expect(roles).not.toContain("lead");

  await expect(
    runWorkAssistance(
      input,
      async (job) => {
        roles.push(job.role);
        return { quotes: [], limitation: "" };
      },
      new AbortController().signal,
      async () => {
        throw Error("budget exhausted");
      }
    )
  ).rejects.toThrow("budget exhausted");
  expect(roles).not.toContain("lead");
});

test("single means one call unless a separate first impression is explicitly requested", async () => {
  const result = await runWorkAssistance(
    { ...input, route: "single", freshReader: false },
    async () => proposal,
    new AbortController().signal
  );
  expect(result.calls.map((c) => c.role)).toEqual(["lead"]);
  expect(shouldSplitReadings("single", input.passages)).toBe(false);
  expect(shouldSplitReadings("parallel", input.passages.slice(0, 1))).toBe(false);
  expect(
    WorkRequestSchema.safeParse({ ...input, passages: [input.passages[0], input.passages[0]] })
      .success
  ).toBe(false);
  expect(WorkRequestSchema.safeParse({ ...input, memory: "do not read" }).success).toBe(false);
  expect(WorkRequestSchema.safeParse({ ...input, artifact: undefined }).success).toBe(false);
  expect(
    WorkRequestSchema.safeParse({ ...input, passages: [{ kind: "note", text: "x".repeat(6001) }] })
      .success
  ).toBe(false);
  expect(workModel(models.anthropic.opus.id)).toBeUndefined();
  expect(workModel("unlisted/other")).toBeUndefined();
});

test("a receipt distinguishes billed, estimated and unavailable cost", () => {
  const usage = { inputTokens: 100, outputTokens: 10 } as Parameters<typeof callUsage>[1];
  expect(callUsage(input.modelId, usage, { gateway: { cost: "0.003" } })).toMatchObject({
    basis: "billed",
    costUsd: 0.003,
  });
  expect(callUsage(input.modelId, usage, {}).basis).toBe("estimated");
  expect(callUsage("no/catalog", usage, {})).toMatchObject({ basis: "unavailable", costUsd: null });
});

test("excerpts share only exact scout quotes with the lead, even if a specialist fails", async () => {
  const result = await runWorkAssistance(
    { ...input, route: "extract", scoutFocus: "Look for water.", freshReader: false },
    async (job) => {
      if (job.role === "scout") {
        expect(job.prompt).toContain("Look for water.");
        expect(job.prompt).not.toContain(input.prompt);
        if (job.passage === 2) throw Error("failure");
        return {
          quotes: [
            { quote: "water.", note: "not approved" },
            { quote: "Potatoes", note: "invented" },
          ],
          limitation: "private comment",
        };
      }
      for (const missing of [
        "Add water.",
        "Use unsalted",
        "Potatoes",
        "private comment",
        "not approved",
        "Look for water.",
      ]) {
        expect(job.prompt).not.toContain(missing);
      }
      expect(job.prompt).toContain("water.");
      return {
        ...proposal,
        evidence: [...proposal.evidence, { passage: 1, quote: "water.", note: "seen" }],
      };
    },
    new AbortController().signal
  );
  expect(result.proposal.evidence).toEqual([{ passage: 1, quote: "water.", note: "seen" }]);
  expect(result.warnings.join(" ")).toContain("omitted");
  expect(result.warnings.join(" ")).toContain("missing context");
});

test("a separately invited reader can overlap a single lead and does not receive ingredient annotations", async () => {
  const seen: WorkCall[] = [];
  let finish!: () => void;
  const reader = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const out = runWorkAssistance(
    {
      ...input,
      route: "single",
      artifact: {
        kind: "recipe",
        recipe: {
          title: "My meal",
          steps: ["Taste"],
          ingredients: [{ name: "stock", note: "private annotation" }],
        },
      },
    },
    async (job) => {
      seen.push(job);
      if (job.role === "lead") return proposal;
      await reader;
      return { reaction: "Unclear", question: "" };
    },
    new AbortController().signal
  );
  expect(seen.map((s) => s.role)).toEqual(["reader", "lead"]);
  expect(seen[0]!.prompt).not.toContain("private annotation");
  finish();
  expect((await out).reader?.reaction).toBe("Unclear");
});
