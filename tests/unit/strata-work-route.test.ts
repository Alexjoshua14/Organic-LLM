import { afterEach, expect, spyOn, test } from "bun:test";

import * as lab from "@/lib/admin/lab-access";
import * as strata from "@/data/supabase/strata";
import * as gate from "@/lib/api/plan-budget-gate";
import * as readOnly from "@/lib/strata/preview-read-only";
import * as gateway from "@/lib/strata/work/gateway";
import * as ledger from "@/lib/llm/strata-call";
import { models } from "@/lib/schemas/chat-models";
import { POST } from "@/app/api/prototypes/strata/work/route";

const restores: { mockRestore(): void }[] = [];
afterEach(() => {
  while (restores.length) restores.pop()?.mockRestore();
});

const pageId = crypto.randomUUID();
const access = { clerkUserId: "synthetic", sbUserId: crypto.randomUUID() };
const body = {
  pageId,
  modelId: models.openai.sol.id,
  effort: "low",
  route: "parallel",
  freshReader: false,
  prompt: "Keep this private",
  passages: [
    { kind: "web", text: "A" },
    { kind: "note", text: "B" },
  ],
};
const post = (amend: Record<string, unknown> = {}, signal?: AbortSignal) =>
  POST(
    new Request("https://example.org/work", {
      method: "POST",
      body: JSON.stringify({ ...body, ...amend }),
      signal,
    })
  );

function setup() {
  const permission = spyOn(lab, "requireLabAccess").mockResolvedValue(access);
  const writable = spyOn(readOnly, "isStrataPreviewReadOnly").mockReturnValue(false);
  const owner = spyOn(strata, "ownsStrataPage").mockResolvedValue(true);
  const read = spyOn(strata, "getStrataPageById").mockRejectedValue(
    Error("No material should be read")
  );
  const budget = spyOn(gate, "requirePlanBudget").mockResolvedValue(null);
  const calls: string[] = [];
  const record = spyOn(ledger, "strataCallOptions").mockImplementation(({ signal }) => ({
    providerOptions: {
      gateway: { zeroDataRetention: true, tags: [] as string[], user: access.sbUserId },
    },
    abortSignal: signal,
    maxRetries: 0,
    onStepEnd: async () => {},
  }));
  const run = spyOn(gateway, "gatewayRunner").mockImplementation((hooks) => async (job) => {
    calls.push(job.role);
    const options = hooks(job);
    await options.onStepEnd({ usage: { inputTokens: 100, outputTokens: 10 } as never });
    if (job.role === "scout") return { quotes: [], limitation: "" };
    return {
      response: "A preview",
      note: null,
      recipe: null,
      study: null,
      evidence: [],
      unresolved: [],
    };
  });
  restores.push(permission, writable, owner, read, budget, record, run);
  return { permission, writable, owner, read, budget, record, run, calls };
}

test("lab, write, owner and plan checks prevent dispatch without reading page content", async () => {
  const { permission, writable, owner, read, budget, run } = setup();
  writable.mockReturnValueOnce(true);
  expect((await post()).status).toBe(403);
  permission.mockResolvedValueOnce(null);
  expect((await post()).status).toBe(403);
  expect((await post({ memory: "forged" })).status).toBe(400);
  expect((await post({ modelId: "unsupported" })).status).toBe(400);
  expect((await post({ prompt: "a".repeat(200000) })).status).toBe(413);
  expect(owner).not.toHaveBeenCalled();
  owner.mockResolvedValueOnce(false);
  expect((await post()).status).toBe(404);
  expect(owner).toHaveBeenCalledWith(pageId, access.sbUserId);
  expect(budget).not.toHaveBeenCalled();
  budget.mockResolvedValueOnce(new Response(null, { status: 429 }));
  expect((await post()).status).toBe(429);
  expect(budget).toHaveBeenCalledWith(access);
  expect(read).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

test("attribute calls to the authenticated owner, gate later spending and do not cache a preview", async () => {
  const { budget, calls, record, read } = setup();
  const response = await post();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(calls).toEqual(["scout", "scout", "lead"]);
  expect(budget).toHaveBeenCalledTimes(2);
  expect(read).not.toHaveBeenCalled();
  expect(record.mock.calls.map(([call]) => [call.ownerId, call.operation])).toEqual(
    calls.map((role) => [access.sbUserId, "strata.work." + role])
  );
  budget.mockResolvedValueOnce(null).mockResolvedValueOnce(new Response(null, { status: 429 }));
  expect((await post()).status).toBe(429);
  expect(calls.slice(3)).toEqual(["scout", "scout"]);
});

test("a failed ledger, abort or upstream error cannot leak a prompt or start a subsequent wave", async () => {
  const { record, run, calls } = setup();
  const defaults = record.getMockImplementation()!;
  record.mockImplementationOnce((args) => ({
    ...defaults(args),
    onStepEnd: async () => {
      throw Error(body.prompt);
    },
  }));
  const blocked = await post();
  expect(blocked.status).toBe(503);
  expect(await blocked.text()).not.toContain(body.prompt);
  expect(calls).toEqual(["scout", "scout"]);
  expect((await post({}, AbortSignal.abort())).status).toBe(499);
  expect(calls).toHaveLength(2);
  run.mockImplementationOnce(() => async () => {
    throw Error(body.prompt);
  });
  const failed = await post({ route: "single" });
  expect(failed.status).toBe(502);
  expect(await failed.text()).not.toContain(body.prompt);
});
