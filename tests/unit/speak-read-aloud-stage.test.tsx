import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { useState } from "react";

import {
  finishPlayback,
  flush,
  installControlledSpeechFetch,
  installFakeMediaElement,
  mediaCalls,
  rejectNextPlay,
  tick,
  uninstallFakeMediaElement,
  until,
  untilRequests,
} from "../helpers/fake-media";
import { render } from "../helpers/render";

import { ReadAloudStage } from "@/app/speak/_components/ReadAloudStage";
import { chunkTextForSpeak } from "@/lib/speak/chunk-text";

const realCreateObjectURL = URL.createObjectURL;
const realRevokeObjectURL = URL.revokeObjectURL;

let runCounter = 0;

/**
 * Synthetic long text: enough paragraphs for several passages. A per-test tag keeps the TTS
 * audio cache (shared in this process) from turning a request into a cache hit.
 */
function longText(paragraphs = 14) {
  const tag = `run ${++runCounter}`;

  return Array.from(
    { length: paragraphs },
    (_, i) =>
      `Paragraph ${i + 1} of a synthetic status update, ${tag}. ` +
      "The build finished, the checks passed and the preview is ready for review. ".repeat(5)
  ).join("\n\n");
}

function Harness({ initial = "" }: { initial?: string }) {
  const [text, setText] = useState(initial);

  return <ReadAloudStage text={text} onTextChange={setText} />;
}

function audioEl() {
  return document.querySelector("audio")!;
}

async function settle(times = 8) {
  await act(() => flush(times));
}

/** Answer the newest speech request and let its clip load and start playing. */
/** Waits for something React renders: each tick runs inside act so updates commit. */
async function waitForUi(condition: () => boolean, label: string) {
  for (let i = 0; i < 500; i += 1) {
    if (condition()) return;
    await act(() => tick());
  }
  throw new Error(`Timed out waiting for ${label}`);
}

/** Answer the newest speech request and let its clip load and start playing. */
async function deliverClip(speech: ReturnType<typeof installControlledSpeechFetch>) {
  const previous = audioEl().src;

  await act(async () => {
    speech.requests.at(-1)!.respond();
    await until(() => audioEl().src !== previous && audioEl().src.startsWith("blob:"), "clip");
    audioEl().dispatchEvent(new Event("loadedmetadata"));
    await flush();
  });
}

/** A response arrives for a request that was cancelled: give it time to (not) do anything. */
async function deliverLateClip(speech: ReturnType<typeof installControlledSpeechFetch>) {
  await act(async () => {
    speech.requests.at(-1)!.respond();
    await flush(30);
    audioEl().dispatchEvent(new Event("loadedmetadata"));
    await flush();
  });
}

/** Clicks Start reading and waits for the request it makes. */
async function start(speech: ReturnType<typeof installControlledSpeechFetch>, count = 1) {
  fireEvent.click(screen.getByRole("button", { name: "Start reading" }));
  await act(() => untilRequests(speech, count));
}

describe("ReadAloudStage", () => {
  let speech: ReturnType<typeof installControlledSpeechFetch>;

  beforeEach(() => {
    installFakeMediaElement();
    speech = installControlledSpeechFetch();
    let n = 0;

    URL.createObjectURL = () => `blob:stage-${++n}`;
    URL.revokeObjectURL = () => {};
  });

  afterEach(() => {
    cleanup();
    speech.restore();
    uninstallFakeMediaElement();
    URL.createObjectURL = realCreateObjectURL;
    URL.revokeObjectURL = realRevokeObjectURL;
  });

  test("editor shows real limits and passages, and enables Start reading only with text", () => {
    const text = longText();
    const passages = chunkTextForSpeak(text).length;

    render(<Harness />);
    expect(screen.getByText("Up to 10,000 tokens")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start reading" }).hasAttribute("disabled")).toBe(
      true
    );

    fireEvent.change(screen.getByLabelText("Text to read aloud"), { target: { value: text } });

    expect(passages).toBeGreaterThan(1);
    expect(screen.getByText(new RegExp(`${passages} passages`))).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start reading" }).hasAttribute("disabled")).toBe(
      false
    );
  });

  test("over the limit: Start reading is disabled and the reason is shown", () => {
    render(<Harness initial={"word ".repeat(9_000)} />);

    expect(screen.getByRole("button", { name: "Start reading" }).hasAttribute("disabled")).toBe(
      true
    );
    expect(screen.getByText(/Shorten or split/)).toBeTruthy();
    expect(screen.getByLabelText("Text to read aloud").getAttribute("aria-invalid")).toBe("true");
  });

  test("Stop is available while preparing, and a late response never plays", async () => {
    render(<Harness initial={longText()} />);

    await start(speech);

    expect(screen.getByRole("status").textContent).toContain("Preparing passage 1 of");
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await settle();

    expect(speech.requests[0]!.signal?.aborted).toBe(true);
    await deliverLateClip(speech);

    expect(mediaCalls(audioEl()).clipPlays).toBe(0);
    // The draft is still there to read again.
    expect((screen.getByLabelText("Text to read aloud") as HTMLTextAreaElement).value).toContain(
      "Paragraph 14"
    );
  });

  test("Start unlocks audio inside the tap, before the first passage arrives (iOS)", async () => {
    render(<Harness initial={longText(2)} />);
    fireEvent.click(screen.getByRole("button", { name: "Start reading" }));

    // Synchronously, in the click: a silent primer is loaded and played.
    expect(audioEl().src.startsWith("data:audio/")).toBe(true);
    expect(mediaCalls(audioEl()).playCalls).toBe(1);
    expect(mediaCalls(audioEl()).clipPlays).toBe(0);
    // The primer's own play event never reaches the session.
    expect(screen.getByRole("status").textContent).toContain("Preparing");
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
    await act(() => untilRequests(speech, 1));
  });

  test("Ctrl or Cmd + Enter in the editor starts reading", async () => {
    render(<Harness initial={longText(2)} />);
    fireEvent.keyDown(screen.getByLabelText("Text to read aloud"), {
      key: "Enter",
      metaKey: true,
    });
    await act(() => untilRequests(speech, 1));

    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
  });

  test("a double press buys one synthesis", async () => {
    render(<Harness initial={longText(2)} />);
    const button = screen.getByRole("button", { name: "Start reading" });

    fireEvent.click(button);
    fireEvent.click(button);
    await act(() => untilRequests(speech, 1));
    await settle();

    expect(speech.requests).toHaveLength(1);
  });

  test("plays every passage in order, with pause, resume and Stop while playing", async () => {
    const text = longText();
    const passages = chunkTextForSpeak(text);

    render(<Harness initial={text} />);
    await start(speech);
    await deliverClip(speech);

    expect(speech.requests[0]!.text).toBe(passages[0]!);
    expect(screen.getByRole("status").textContent).toContain(
      `Reading passage 1 of ${passages.length}`
    );
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(mediaCalls(audioEl()).paused).toBe(true);
    expect(screen.getByRole("status").textContent).toContain("Paused on passage 1");
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(mediaCalls(audioEl()).paused).toBe(false);

    for (let i = 1; i < passages.length; i += 1) {
      act(() => finishPlayback(audioEl()));
      await act(() => untilRequests(speech, i + 1));
      expect(speech.requests).toHaveLength(i + 1);
      expect(speech.requests[i]!.text).toBe(passages[i]!);
      expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
      await deliverClip(speech);
    }

    act(() => finishPlayback(audioEl()));
    await waitForUi(
      () => (screen.getByRole("status").textContent ?? "").includes("Finished reading."),
      "finished"
    );
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  });

  test("iOS Safari refuses autoplay: Play and Stop are offered, and Play starts it", async () => {
    render(<Harness initial={longText(2)} />);
    await start(speech);
    // The primer played inside the tap; the clip that arrives later is refused.
    rejectNextPlay("NotAllowedError");
    await deliverClip(speech);
    await waitForUi(
      () => (screen.getByRole("status").textContent ?? "").includes("Press Play to listen"),
      "blocked state"
    );

    expect(mediaCalls(audioEl()).paused).toBe(true);
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    await settle();

    expect(mediaCalls(audioEl()).paused).toBe(false);
    expect(screen.getByRole("status").textContent).toContain("Reading");
  });

  test("Stop mid-playback silences the audio and returns to the draft", async () => {
    render(<Harness initial={longText()} />);
    await start(speech);
    await deliverClip(speech);

    expect(mediaCalls(audioEl()).paused).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await settle();

    expect(mediaCalls(audioEl()).paused).toBe(true);
    expect(screen.getByLabelText("Text to read aloud")).toBeTruthy();
  });

  test("after Stop, keyboard focus lands on Start reading, never on Clear", async () => {
    render(<Harness initial={longText()} />);
    await start(speech);
    await deliverClip(speech);

    const stop = screen.getByRole("button", { name: "Stop" });

    stop.focus();
    fireEvent.click(stop);
    await settle();

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Start reading" }));
    expect((screen.getByLabelText("Text to read aloud") as HTMLTextAreaElement).value).toContain(
      "Paragraph 14"
    );
  });

  test("Escape stops from anywhere on the page", async () => {
    render(<Harness initial={longText()} />);
    await start(speech);
    await deliverClip(speech);

    fireEvent.keyDown(window, { key: "Escape" });
    await settle();

    expect(mediaCalls(audioEl()).paused).toBe(true);
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  });

  test("Stop between passages cancels the next one", async () => {
    render(<Harness initial={longText()} />);
    await start(speech);
    await deliverClip(speech);

    act(() => finishPlayback(audioEl()));
    await act(() => untilRequests(speech, 2));
    expect(speech.requests).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await settle();
    expect(speech.requests[1]!.signal?.aborted).toBe(true);

    await deliverLateClip(speech);
    expect(mediaCalls(audioEl()).paused).toBe(true);
  });

  test("a failure on passage 2 says so, keeps Stop, and Try again re-requests passage 2", async () => {
    const text = longText();
    const passages = chunkTextForSpeak(text);

    render(<Harness initial={text} />);
    await start(speech);
    await deliverClip(speech);
    act(() => finishPlayback(audioEl()));
    await act(() => untilRequests(speech, 2));

    act(() => speech.requests[1]!.fail(500));
    await waitForUi(() => screen.queryByRole("alert") !== null, "error alert");

    const alert = screen.getByRole("alert");

    expect(alert.textContent).toContain(`Couldn't prepare passage 2 of ${passages.length}`);
    expect(screen.getByRole("button", { name: "Back to text" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await act(() => untilRequests(speech, 3));

    expect(speech.requests).toHaveLength(3);
    expect(speech.requests[2]!.text).toBe(passages[1]!);
    expect(screen.getByRole("status").textContent).toContain("Preparing passage 2");
  });

  test("a dropped connection is reported, not left spinning", async () => {
    render(<Harness initial={longText(2)} />);
    await start(speech);

    act(() => speech.requests[0]!.reject());
    await waitForUi(() => screen.queryByRole("alert") !== null, "error alert");

    expect(screen.getByRole("alert").textContent).toContain("The connection dropped");
  });

  test("unmounting mid-playback stops audio and cancels requests", async () => {
    const view = render(<Harness initial={longText()} />);

    await start(speech);
    await deliverClip(speech);
    const audio = audioEl();

    expect(mediaCalls(audio).paused).toBe(false);
    view.unmount();
    await settle();

    expect(mediaCalls(audio).paused).toBe(true);
  });

  test("unmounting while preparing aborts the request; a late response never plays", async () => {
    const view = render(<Harness initial={longText()} />);

    await start(speech);
    const audio = audioEl();

    view.unmount();
    await settle();

    expect(speech.requests[0]!.signal?.aborted).toBe(true);
    await act(async () => {
      speech.requests[0]!.respond();
      await flush(10);
    });
    expect(mediaCalls(audio).clipPlays).toBe(0);
  });
});
