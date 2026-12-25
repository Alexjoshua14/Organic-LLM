import type { ReactNode } from "react";

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";

import {
  flush,
  installControlledSpeechFetch,
  installFakeMediaElement,
  mediaCalls,
  uninstallFakeMediaElement,
  until,
  untilRequests,
} from "../helpers/fake-media";
import { render } from "../helpers/render";

// Live needs the app-wide voice and persona providers; this file is about what the shell does
// to Read aloud when the mode changes, so Live is a stand-in with the same mode switch.
mock.module("@/app/speak/_components/LiveVoiceStage", () => ({
  LiveVoiceStage: ({ onExit }: { onExit?: () => void }) => (
    <div>
      <p>Live stage</p>
      <button type="button" onClick={onExit}>
        Read aloud mode
      </button>
    </div>
  ),
}));
mock.module("@/components/background/AdaptiveLiquidChrome", () => ({ default: () => null }));
mock.module("@/components/layout/page", () => ({
  default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

const { SpeakShell } = await import("@/app/speak/_components/SpeakShell");

const realCreateObjectURL = URL.createObjectURL;
const realRevokeObjectURL = URL.revokeObjectURL;

// A fresh text per test: a repeated passage would come from the local TTS cache, not a request.
let draftCounter = 0;
const draft = () =>
  Array.from(
    { length: 12 },
    (_, i) =>
      `Synthetic paragraph ${i + 1} for shell test ${++draftCounter}. ` +
      "Nothing here is real user content; it only has to be long. ".repeat(6)
  ).join("\n\n");

describe("SpeakShell: Read aloud across mode switches", () => {
  let speech: ReturnType<typeof installControlledSpeechFetch>;

  beforeEach(() => {
    installFakeMediaElement();
    speech = installControlledSpeechFetch();
    URL.createObjectURL = () => "blob:shell";
    URL.revokeObjectURL = () => {};
  });

  afterEach(() => {
    cleanup();
    speech.restore();
    uninstallFakeMediaElement();
    URL.createObjectURL = realCreateObjectURL;
    URL.revokeObjectURL = realRevokeObjectURL;
  });

  function openReadAloud() {
    fireEvent.click(screen.getByRole("button", { name: "Read aloud mode" }));
  }

  function switchToLive() {
    fireEvent.click(screen.getByRole("button", { name: /Live/ }));
  }

  test("the draft survives Live and back", () => {
    const DRAFT = draft();

    render(<SpeakShell />);
    openReadAloud();
    fireEvent.change(screen.getByLabelText("Text to read aloud"), { target: { value: DRAFT } });

    switchToLive();
    expect(screen.getByText("Live stage")).toBeTruthy();
    openReadAloud();

    expect((screen.getByLabelText("Text to read aloud") as HTMLTextAreaElement).value).toBe(DRAFT);
  });

  test("switching to Live while reading silences it and cancels the next request", async () => {
    const DRAFT = draft();

    render(<SpeakShell />);
    openReadAloud();
    fireEvent.change(screen.getByLabelText("Text to read aloud"), { target: { value: DRAFT } });
    fireEvent.click(screen.getByRole("button", { name: "Start reading" }));
    await act(() => untilRequests(speech, 1));

    await act(async () => {
      speech.requests[0]!.respond();
      await until(() => document.querySelector("audio")!.src.startsWith("blob:"), "clip");
      document.querySelector("audio")!.dispatchEvent(new Event("loadedmetadata"));
      await flush();
    });
    const audio = document.querySelector("audio")!;

    expect(mediaCalls(audio).paused).toBe(false);

    switchToLive();
    await act(() => flush(8));

    expect(mediaCalls(audio).paused).toBe(true);

    openReadAloud();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    expect((screen.getByLabelText("Text to read aloud") as HTMLTextAreaElement).value).toBe(DRAFT);
  });

  test("switching to Live while preparing aborts the request; nothing plays later", async () => {
    const DRAFT = draft();

    render(<SpeakShell />);
    openReadAloud();
    fireEvent.change(screen.getByLabelText("Text to read aloud"), { target: { value: DRAFT } });
    fireEvent.click(screen.getByRole("button", { name: "Start reading" }));
    await act(() => untilRequests(speech, 1));
    const audio = document.querySelector("audio")!;

    switchToLive();
    await act(() => flush(8));
    expect(speech.requests[0]!.signal?.aborted).toBe(true);

    await act(async () => {
      speech.requests[0]!.respond();
      await flush(10);
    });
    expect(mediaCalls(audio).playCalls).toBe(0);
  });
});
