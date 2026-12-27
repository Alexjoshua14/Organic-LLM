import { afterAll, afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { act, cleanup, waitFor } from "@testing-library/react";
import { useRef, useState } from "react";

import { render } from "../helpers/render";

import * as store from "@/lib/chat/composer-draft-store";

const clerk = { ...(await import("@clerk/nextjs")) };

mock.module("@clerk/nextjs", () => ({ ...clerk, useUser: () => ({ user: null }) }));
afterAll(() => {
  mock.module("@clerk/nextjs", () => clerk);
});

const { useComposerDraft } = await import("@/hooks/use-composer-draft");

const PAST_SAVE_DELAY_MS = 350;
const noHigherPriority = () => false;
let load: ReturnType<typeof spyOn<typeof store, "loadDraft">>;
let save: ReturnType<typeof spyOn<typeof store, "saveDraft">>;
let enabled: ReturnType<typeof spyOn<typeof store, "isComposerDraftPersistenceEnabled">>;
let setText: (value: string) => void;

beforeEach(() => {
  enabled = spyOn(store, "isComposerDraftPersistenceEnabled").mockReturnValue(true);
  save = spyOn(store, "saveDraft").mockResolvedValue();
  load = spyOn(store, "loadDraft");
});

afterEach(() => {
  cleanup();
  for (const spy of [enabled, save, load]) spy.mockRestore();
});

function Composer() {
  const [text, set] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);

  setText = set;
  useComposerDraft({
    chatId: "thread-a",
    text,
    setText: set,
    textareaRef: ref,
    status: "ready",
    hasHigherPriorityHydration: noHigherPriority,
  });

  return <output data-testid="text">{text}</output>;
}

const saves = () => save.mock.calls.map(([, text]) => text);

test("a slow restore is not beaten by a save of the still-empty composer", async () => {
  let finish!: (draft: string) => void;

  load.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  const view = render(<Composer />);

  await act(() => Bun.sleep(PAST_SAVE_DELAY_MS));
  expect(saves()).toEqual([]);
  await act(async () => finish("Unsent words"));
  await waitFor(() => expect(view.getByTestId("text").textContent).toBe("Unsent words"));
});

test("leaving before the draft is restored keeps it", async () => {
  load.mockReturnValue(new Promise(() => {}));
  render(<Composer />).unmount();
  await act(async () => {});
  expect(saves()).toEqual([]);
});

test("emptying the composer still removes the draft", async () => {
  load.mockResolvedValue("Unsent words");
  const view = render(<Composer />);

  await waitFor(() => expect(view.getByTestId("text").textContent).toBe("Unsent words"));
  await act(async () => setText(""));
  await act(() => Bun.sleep(PAST_SAVE_DELAY_MS));
  expect(saves().at(-1)).toBe("");
});
