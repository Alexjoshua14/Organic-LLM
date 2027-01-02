import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as clerk from "@clerk/nextjs/server";
import * as ai from "ai";

import * as chats from "@/data/supabase/chat";
import * as profiles from "@/data/supabase/profiles";
import * as sessions from "@/data/supabase/rabbitholes";
import * as strata from "@/data/supabase/strata";
import * as store from "@/lib/chat/chat-store";
import { loadHomepageRoutingCandidates } from "@/lib/chat/load-homepage-routing-candidates";
import { routeHomepagePrompt } from "@/lib/chat/thread-routing";
import * as authority from "@/lib/memory/lifecycle/authority";
import * as budgets from "@/lib/plans/llm-budget-hooks";
import * as metrics from "@/lib/llm/metrics";

const historical = {
  sessionId: "fictional-session",
  rootQuestion: "old generated root",
  rootTitle: "old headline",
  summary: "old takeaways",
  pathLength: 1,
  createdAt: "2032-05-06",
  updatedAt: "2032-05-07",
};
const spies: Array<{ mockRestore(): void }> = [];
const sent: string[] = [];
let stage = "";
let current = true;
let requests = 0;

beforeEach(() => {
  requests = 0;
  current = true;
  stage = "";
  sent.length = 0;
  spies.push(
    spyOn(globalThis, "fetch").mockImplementation((async () => {
      requests++;
      throw new Error("Offline test attempted network access");
    }) as unknown as typeof fetch),
    spyOn(clerk, "auth").mockResolvedValue({ userId: "fictional-user" } as never),
    spyOn(profiles, "getSupabaseUserId").mockResolvedValue({ data: "owner", error: null }),
    spyOn(strata, "listStrataPagesWithRoutingExcerpts").mockResolvedValue([]),
    spyOn(store, "getChats").mockResolvedValue({
      data: [{ id: "drawer-thread", feature: "rabbit_hole", title: "old drawer title" }],
      error: null,
    } as never),
    spyOn(store, "createChat").mockResolvedValue({ data: "new-chat", error: null } as never),
    spyOn(chats, "getConversationSummary").mockResolvedValue({
      data: "old drawer summary",
      error: null,
    }),
    spyOn(sessions, "getAllSessions").mockImplementation(async () => {
      if (stage === "load") current = false;

      return { data: [historical], error: null };
    }),
    spyOn(authority, "memoryPermit").mockImplementation(async () =>
      current ? { enabled: true, generation: 0, sequence: 3 } : null
    ),
    spyOn(authority, "memoryStillCurrent").mockImplementation(async () => current),
    spyOn(budgets, "createAuthenticatedLlmBudgetHooks").mockImplementation(async () => {
      if (stage === "budget") current = false;

      return { prepareStep: async () => ({}), onStepFinish: async () => {} };
    }),
    spyOn(ai, "generateObject").mockImplementation((async (options: {
      prompt: string;
      maxRetries?: number;
    }) => {
      sent.push(options.prompt);
      if (stage === "inference") current = false;
      expect(options.maxRetries).toBe(0);

      return { object: { selectedCandidateIndex: 1 } };
    }) as never),
    spyOn(metrics, "recordLlmCall").mockImplementation(() => {})
  );
});

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
  expect(requests).toBe(0);
});

describe("Rabbit Hole homepage routing", () => {
  const request = { prompt: "Next experiment", coalescenceMode: true };

  test("off excludes all automatic copies, including a second linked drawer thread, while keeping manual navigation", async () => {
    current = false;
    expect((await loadHomepageRoutingCandidates(true)).data).toEqual([]);
    const launcher = await loadHomepageRoutingCandidates(true, { purpose: "launcher" });

    expect(launcher.data?.find((row) => row.kind === "rabbit_hole")?.title).toBe(
      historical.rootTitle
    );
    expect(launcher.data?.find((row) => row.kind === "thread")?.summaryText).toBe(
      "old drawer summary"
    );
  });

  test("untouched accounts can still route to the original research", async () => {
    const result = await routeHomepagePrompt(request);

    expect(result.data).toMatchObject({
      outcome: "match",
      href: "/rabbitholes?sessionId=fictional-session",
    });
    expect(sent[0]).toContain(historical.rootTitle);
  });

  for (const cut of ["load", "budget", "inference"]) {
    test("discards a stale route when consent changes during " + cut, async () => {
      stage = cut;
      const result = await routeHomepagePrompt(request);

      expect(result.data).toMatchObject({ outcome: "new", chatId: "new-chat" });
      expect(sent).toHaveLength(cut === "inference" ? 1 : 0);
    });
  }
});
