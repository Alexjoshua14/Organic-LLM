import { afterEach, expect, spyOn, test } from "bun:test";
import * as clerk from "@clerk/nextjs/server";

import { openStrataAssistantAction } from "@/app/sandbox/prototypes/strata/actions";
import * as profiles from "@/data/supabase/profiles";
import * as pages from "@/data/supabase/strata";
import * as agent from "@/data/supabase/strata-agent";
import * as chat from "@/lib/chat/chat-store";

const pageId = "550e8400-e29b-41d4-a716-446655440000";
const restores: { mockRestore(): void }[] = [];
afterEach(() => {
  while (restores.length) restores.pop()?.mockRestore();
});

function setup() {
  const auth = spyOn(clerk, "auth").mockResolvedValue({ userId: "clerk" } as never);
  const owner = spyOn(profiles, "getSupabaseUserId").mockResolvedValue({
    data: "profile",
    error: null,
  });
  const owns = spyOn(pages, "ownsStrataPage").mockResolvedValue(true);
  const thread = spyOn(agent, "ensureStrataAgentThread").mockResolvedValue("thread");
  const history = spyOn(chat, "loadChat").mockResolvedValue({
    data: { thread: { id: "thread" }, messages: [] },
    error: null,
  } as never);

  // Other route suites can install Bun mocks for these same imports.
  for (const spy of [auth, owner, owns, thread, history]) {
    spy.mockClear();
    restores.push(spy);
  }
  return { auth, owner, owns, thread, history };
}

test("assistant rejects invalid, device, signed-out and foreign page requests before touching threads", async () => {
  const { auth, owns, thread, history } = setup();
  expect(await openStrataAssistantAction("")).toBeNull();
  expect(await openStrataAssistantAction("local-" + pageId)).toBeNull();
  expect(auth).not.toHaveBeenCalled();
  auth.mockResolvedValueOnce({ userId: null } as never);
  expect(await openStrataAssistantAction()).toBeNull();
  owns.mockResolvedValueOnce(false);
  expect(await openStrataAssistantAction(pageId)).toBeNull();
  expect(owns).toHaveBeenCalledWith(pageId, "profile");
  expect(thread).not.toHaveBeenCalled();
  expect(history).not.toHaveBeenCalled();
});

test("assistant binds the hub and page scopes to the signed-in profile and tolerates history failures", async () => {
  const { owns, thread, history } = setup();
  expect((await openStrataAssistantAction())?.thread.id).toBe("thread");
  expect(owns).not.toHaveBeenCalled();
  expect(thread).toHaveBeenCalledWith("profile", { kind: "hub" });
  history.mockRejectedValueOnce(new Error("private database detail"));
  expect(await openStrataAssistantAction(pageId)).toBeNull();
  expect(thread).toHaveBeenCalledWith("profile", { kind: "page", pageId });
  expect((await openStrataAssistantAction(pageId))?.thread.id).toBe("thread");
  expect(history).toHaveBeenCalledWith("thread");
});
