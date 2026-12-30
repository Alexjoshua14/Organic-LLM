import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { act, cleanup, fireEvent } from "@testing-library/react";

import { render } from "../helpers/render";
import { waitUntil } from "../helpers/wait";

import { ThreadReferenceCard } from "@/components/chat/thread-reference/thread-reference-card";
import { ArcadiaChatSettingsDialog } from "@/components/chat/arcadia-chat-settings-dialog";
import * as titles from "@/components/chat/chat-thread-title-overlay";
import * as voice from "@/components/voice/voice-session-provider";
import * as chat from "@/lib/context/chat-context";
import { THREAD_REFERENCE_FALLBACK } from "@/lib/chat/thread-reference";

const id = "38f7c69e-d5a6-4a2d-a25b-4de75f21b61f";
const generated = "Older notes described watercolor classes on Tuesday evenings";
const startVoice = mock(async () => undefined);
const spies: Array<{ mockRestore(): void }> = [];
const requests: Array<{ url: string; init?: RequestInit; finish: (reply: unknown) => void }> = [];

beforeEach(() => {
  requests.length = 0;
  startVoice.mockClear();
  spies.push(
    spyOn(voice, "useVoiceSessionOptional").mockReturnValue({
      speakToSubagent: startVoice,
      connecting: false,
    } as never),
    spyOn(chat, "useSharedChatContext").mockReturnValue({ refreshSidebarChats: () => {} } as never),
    spyOn(titles, "useResolvedThreadTitle").mockReturnValue("Fictional thread"),
    spyOn(globalThis, "fetch").mockImplementation(
      ((url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((resolve) => {
          // Deliberately resolve even after abort to exercise the post-response guard.
          requests.push({
            url: String(url),
            init,
            finish: (reply) => resolve(Response.json(reply)),
          });
        })) as typeof fetch
    )
  );
});

afterEach(() => {
  cleanup();
  for (const spy of spies.splice(0).reverse()) spy.mockRestore();
});

async function complete(index: number, reply: unknown) {
  await act(async () => {
    requests[index].finish(reply);
  });
}

function changeMemory() {
  act(() => {
    window.dispatchEvent(new window.Event("organic:memory-changed"));
  });
}

const label = { data: { id, title: "Art class", source: "generated", essence: generated } };
const fallback = {
  data: { id, title: "Art class", source: "fallback", essence: THREAD_REFERENCE_FALLBACK },
};

test("a changed memory cancels a voice handoff and removes its generated chip", async () => {
  const view = render(<ThreadReferenceCard id={id} memoryEnabled />);
  await complete(0, label);
  await waitUntil(() => !!view.queryByText(generated));
  fireEvent.click(view.getByLabelText("Start a new voice conversation from this thread"));
  expect(JSON.parse(String(requests[1].init?.body))).toEqual({
    threadId: id,
    variant: "voice",
    memory: true,
  });
  changeMemory();
  expect(requests[1].init?.signal?.aborted).toBe(true);
  expect(JSON.parse(String(requests[2].init?.body)).memory).toBe(false);
  expect(view.queryByText(generated)).toBeNull();
  await complete(1, { voiceSeed: { progress: "stale" } });
  await complete(2, fallback);
  expect(startVoice).not.toHaveBeenCalled();
  expect(view.getByRole("link").getAttribute("href")).toBe("/chat/" + id);
  expect(view.queryByText(generated)).toBeNull();
});

test("a pending label cannot overwrite a turn-off or account change", async () => {
  const view = render(<ThreadReferenceCard id={id} memoryEnabled />);
  view.rerender(<ThreadReferenceCard id={id} memoryEnabled={false} />);
  expect(requests[0].init?.signal?.aborted).toBe(true);
  expect(JSON.parse(String(requests[1].init?.body)).memory).toBe(false);
  await complete(1, fallback);
  await complete(0, label);
  expect(view.queryByText(generated)).toBeNull();
  expect(view.queryByText(THREAD_REFERENCE_FALLBACK)).not.toBeNull();
});

test("the Arcadia dialog ignores a summary draft and an old metadata read after revocation", async () => {
  const view = render(
    <ArcadiaChatSettingsDialog
      open
      chatId={id}
      initialTitle="Fictional thread"
      onOpenChange={() => {}}
    />
  );
  expect(requests[0].init?.cache).toBe("no-store");
  await complete(0, { data: { title: "Art class", summary: "Prior summary" } });
  await waitUntil(() => !!view.queryByText("Prior summary"));
  fireEvent.click(view.getByText("Regenerate summary (AI)"));
  expect(requests[1].url).toEndWith("/arcadia/regenerate-summary");
  changeMemory();
  changeMemory();
  expect(requests[1].init?.signal?.aborted).toBe(true);
  expect(requests[2].init?.signal?.aborted).toBe(true);
  await complete(3, { data: { title: "Art class", summary: null } });
  await complete(2, { data: { title: "Art class", summary: "Stale summary" } });
  await complete(1, { data: "Stale draft" });
  expect(view.queryByText("No conversation summary yet.")).not.toBeNull();
  expect(view.queryByText("Stale summary")).toBeNull();
  expect(view.queryByText("Stale draft")).toBeNull();
  expect(view.queryByText("Prior summary")).toBeNull();
});
