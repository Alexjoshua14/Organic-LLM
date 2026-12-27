import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { useRef, useState } from "react";

import { installBrowserMedia } from "../helpers/browser-media";
import { composerField, setComposerText } from "../helpers/composer";

import { DEFAULT_COMPOSER_MODEL } from "@/lib/chat/composer-tool-defaults";
import { coreInputScopes } from "@/lib/core-input/scopes";
import type { ChatModel } from "@/lib/schemas/chat";

const clerk = { ...(await import("@clerk/nextjs")) };
const chat = { ...(await import("@/lib/context/chat-context")) };

mock.module("@clerk/nextjs", () => ({
  ...clerk,
  useUser: () => ({ user: null }),
  useAuth: () => ({ isLoaded: true, userId: null }),
}));
mock.module("@/lib/context/chat-context", () => ({
  ...chat,
  useSharedChatContext: () => ({ refreshSidebarChats: () => undefined }),
}));
const { CoreInput } = await import("@/components/chat/core-input");

let restoreMedia: () => void;

beforeEach(() => {
  restoreMedia = installBrowserMedia();
});
afterEach(() => {
  cleanup();
  restoreMedia();
});
afterAll(() => {
  mock.module("@clerk/nextjs", () => clerk);
  mock.module("@/lib/context/chat-context", () => chat);
});

const send = mock(async (_message: unknown) => undefined);
const scope = coreInputScopes.area("error-recovery-test");

/** A chat whose last request failed, with an error the owner clears on request. */
function Composer() {
  const model = useRef<ChatModel>(DEFAULT_COMPOSER_MODEL);
  const [error, setError] = useState<Error | undefined>(new Error("Load failed"));

  return (
    <CoreInput
      clearError={() => setError(undefined)}
      defaultMemories={false}
      defaultWebSearch={false}
      error={error}
      featureHints={false}
      modelRef={model}
      sendMessage={send}
      showContextBudget={false}
      snapshotScope={scope}
      status={error ? "error" : "ready"}
      stop={async () => undefined}
      useMemoriesRef={useRef(false)}
      useSpeechFriendlyRef={useRef(false)}
      useWebSearchRef={useRef(false)}
    />
  );
}

test("after a failure the composer still sends, once, and the text does not come back", async () => {
  send.mockClear();
  const app = render(<Composer />);

  setComposerText(app.container, "Still here");
  fireEvent.click(await app.findByRole("button", { name: "Submit" }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(send.mock.calls[0]?.[0]).toMatchObject({ text: "Still here" });
  await act(async () => {});
  expect(composerField(app.container).value).toBe("");
});
