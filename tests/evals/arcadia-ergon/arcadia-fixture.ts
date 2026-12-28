import { expect } from "bun:test";
import * as ai from "ai";
import type { UIMessage } from "ai";
import * as clerk from "@clerk/nextjs/server";
import * as next from "next/server";

import { POST } from "@/app/api/chat/route";
import * as chat from "@/data/supabase/chat";
import * as adminChat from "@/data/supabase/chat-admin";
import * as profiles from "@/data/supabase/profiles";
import * as adminProfiles from "@/data/supabase/profiles-admin";
import * as gate from "@/lib/api/chat-llm-gate";
import * as streamAdmission from "@/lib/chat/stream-admission";
import * as connectors from "@/lib/connectors/user-connectors-store";
import * as multitask from "@/lib/llm/subagents/orchestrator/multitask-turn-deps";
import * as dispatch from "@/lib/message-queue/dispatch";
import * as planBudget from "@/lib/plans/plan-budget";
import * as gatewayUsage from "@/lib/usage/record-gateway-call";
import { evaluatePlanBudget } from "@/lib/plans/plan-tags";
import { models } from "@/lib/schemas/chat";
import { defaultUserConnectorsProfile } from "@/lib/schemas/user-connectors";
import {
  ERGON_TEST_OWNER,
  installConnectedErgon,
  uninstallConnectedErgon,
} from "../../helpers/ergon-connected";
import { mockModulePreservingReal } from "../../helpers/module-mock";
import { ERGON_ORIGIN } from "./preload";
import { createReplayModel } from "./scripted-model";

const THREAD_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const CLERK_ID = "arcadia-ergon-eval";
const ok = { ok: true as const, error: null };
// Explicit selection keeps the production provider options identical across both arms.
export const CHAT_MODEL = models.openai.flagship;

export async function createArcadiaFixture(token: string) {
  await installConnectedErgon({
    url: ERGON_ORIGIN,
    token,
    // Organic shows the ticket tools on a write-capable connection. Ergon uses its own
    // read-only credential for this test and enforces that scope on the MCP server.
    scopes: ["read", "write"],
  });
  const saved = new Map<string, UIMessage>();
  let snapshot: UIMessage[] = [];
  const store = async ({ messages }: { messages: UIMessage[] }) => {
    for (const message of messages) saved.set(message.id, JSON.parse(JSON.stringify(message)));

    return ok;
  };
  const deferred: Promise<unknown>[] = [];
  const owner = { data: ERGON_TEST_OWNER, error: null };
  let activeModel: ReturnType<typeof createReplayModel>["model"] | undefined;

  const restore = [
    mockModulePreservingReal("ai", ai, (real) => ({
      streamText: ((options: Parameters<typeof ai.streamText>[0]) => {
        if (!activeModel) throw new Error("Arcadia eval requires its scripted model");

        return real.streamText({ ...options, model: activeModel, maxRetries: 0 });
      }) as typeof ai.streamText,
    })),
    mockModulePreservingReal("@clerk/nextjs/server", clerk, {
      auth: (async () => ({ userId: CLERK_ID })) as unknown as typeof clerk.auth,
    }),
    mockModulePreservingReal("next/server", next, {
      after: (work) =>
        deferred.push(Promise.resolve().then(() => (typeof work === "function" ? work() : work))),
    }),
    mockModulePreservingReal("@/data/supabase/chat", chat, {
      getMessages: async () => ({ data: structuredClone(snapshot), error: null }),
      getMessageCount: async () => ({ data: saved.size, error: null }),
      getConversationSummary: async () => ({ data: "", error: null }),
      getThreadHasTitle: async () => ({ data: true, error: null }),
      getThreadArcadiaStarterKey: async () => ({ data: null, error: null }),
      markChatStreamStarted: async () => ok,
      upsertMessages: store,
    }),
    mockModulePreservingReal("@/data/supabase/chat-admin", adminChat, {
      upsertMessagesWithAdmin: store,
      updateChatStreamWithAdmin: async () => ok,
      recordThreadActivityWithAdmin: async () => ok,
    }),
    mockModulePreservingReal("@/data/supabase/profiles", profiles, {
      getSupabaseUserId: async () => owner,
    }),
    mockModulePreservingReal("@/data/supabase/profiles-admin", adminProfiles, {
      getSupabaseUserIdWithAdmin: async () => owner,
    }),
    mockModulePreservingReal("@/lib/api/chat-llm-gate", gate, {
      requireLlmChatActor: async () => ({
        data: { sbUserId: ERGON_TEST_OWNER, clerkUserId: CLERK_ID },
        error: null,
      }),
    }),
    mockModulePreservingReal("@/lib/chat/stream-admission", streamAdmission, {
      acquireChatStreamLease: async () => ({ ok: true, release: async () => {} }),
    }),
    mockModulePreservingReal("@/lib/connectors/user-connectors-store", connectors, {
      loadUserConnectorsProfile: async () => defaultUserConnectorsProfile(),
    }),
    mockModulePreservingReal(
      "@/lib/llm/subagents/orchestrator/multitask-turn-deps",
      multitask,
      (real) => ({
        createMultitaskTurnDeps: (input) => ({
          ...real.createMultitaskTurnDeps(input),
          getLink: async () => null,
          getHardSetShellAgentId: async () => null,
          isMultitaskEnabled: async () => false,
        }),
      })
    ),
    mockModulePreservingReal("@/lib/message-queue/dispatch", dispatch, {
      kickDispatchAfterStream: async () => {},
    }),
    mockModulePreservingReal("@/lib/plans/plan-budget", planBudget, {
      getPlanBudgetForUser: async () =>
        evaluatePlanBudget({
          plan: "free",
          source: "entitlements",
          usedUsd: 0,
          resetsRemaining: 5,
          cycle: { start: new Date("2026-01-01"), end: new Date("2027-01-01") },
        }),
    }),
    mockModulePreservingReal("@/lib/usage/record-gateway-call", gatewayUsage, {
      recordGatewayCallUsage: async () => {},
    }),
  ];

  return {
    async send(text: string, history: UIMessage[], countMcpRequests: () => number) {
      // Return the state before the optimistic save on this turn, the same for both arms.
      snapshot = structuredClone(history);
      saved.clear();
      const { model, steps } = createReplayModel(countMcpRequests);
      activeModel = model;
      const user: UIMessage = {
        id: history.length ? "follow-up" : "first-user",
        role: "user",
        parts: [{ type: "text", text }],
      };
      const response = await POST(
        new Request("https://arcadia-eval.invalid/api/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: THREAD_ID,
            experience: "arcadia",
            model: CHAT_MODEL,
            message: user,
            memory: false,
            webSearch: false,
          }),
        })
      );
      expect(response.status).toBe(200);
      const stream = await response.text();
      expect(stream.split("\n").filter((line) => line.startsWith('data: {"type":"error"'))).toEqual(
        []
      );
      await Promise.all(deferred.splice(0));
      const assistant = [...saved.values()].findLast((message) => message.role === "assistant");
      if (!assistant) throw new Error("Arcadia did not save an assistant message");
      expect(saved.get(user.id)).toEqual(user);

      return { user, assistant, steps };
    },
    close() {
      uninstallConnectedErgon();
      for (const reset of restore.reverse()) reset();
    },
  };
}
