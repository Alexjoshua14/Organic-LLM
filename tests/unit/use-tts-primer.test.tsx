import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, renderHook } from "@testing-library/react";

import { buildMockNDJSONStream } from "../helpers/mock-tts";
import { ensureDom } from "../helpers/render";

import { useTTS, type TTSStatus } from "@/hooks/use-tts";
import { SILENT_MP3 } from "@/lib/tts/silent-primer";

ensureDom();

const realFetch = globalThis.fetch;
const realCreateObjectURL = URL.createObjectURL;
const realRevokeObjectURL = URL.revokeObjectURL;

function makeAudio() {
  const audio = document.createElement("audio");

  audio.load = () => {};
  audio.play = () => Promise.resolve();
  audio.pause = () => {};
  document.body.appendChild(audio);

  return audio;
}

function setup(audio: HTMLAudioElement) {
  const statuses: TTSStatus[] = [];
  const view = renderHook(() =>
    useTTS({
      audioRef: { current: audio },
      autoplay: false,
      showNativeControls: false,
      onStatusChange: (status) => statuses.push(status),
    })
  );

  return { statuses, ...view };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// The TTS audio cache persists between tests in this process; a repeated text would be a cache hit.
let textCounter = 0;
const TEXT = () => `Hello there ${++textCounter}`;

/** Let the request resolve and the blob attach, then report the clip's metadata as loaded. */
async function finishLoading(audio: HTMLAudioElement) {
  for (let i = 0; i < 50 && !audio.src.startsWith("blob:"); i += 1) await tick();
  audio.dispatchEvent(new Event("loadedmetadata"));
  await tick();
}

describe("silent primer clip", () => {
  test("is valid base64 and decodes to an MP3 frame", () => {
    const [, payload] = SILENT_MP3.split("base64,");

    expect(SILENT_MP3.startsWith("data:audio/mpeg;base64,")).toBe(true);
    expect(payload!.length % 4).toBe(0);

    const bytes = Uint8Array.from(atob(payload!), (char) => char.charCodeAt(0));

    expect(bytes.length).toBeGreaterThan(0);
    // MPEG frame sync: 11 set bits.
    expect(bytes[0]).toBe(0xff);
    expect(bytes[1]! & 0xe0).toBe(0xe0);
  });
});

describe("useTTS primer and read-aloud lifecycle", () => {
  let audio: HTMLAudioElement;
  let created = 0;
  let revoked: string[] = [];

  beforeEach(() => {
    audio = makeAudio();
    created = 0;
    revoked = [];
    URL.createObjectURL = () => `blob:test-${++created}`;
    URL.revokeObjectURL = (url: string) => {
      revoked.push(url);
    };
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    URL.createObjectURL = realCreateObjectURL;
    URL.revokeObjectURL = realRevokeObjectURL;
    document.body.innerHTML = "";
  });

  test("play, error and ended on the primer leave a cache-miss read-aloud at processing", async () => {
    // Request never settles: the window between the tap and the first audio byte.
    globalThis.fetch = mock(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    const { result, statuses, unmount } = setup(audio);

    act(() => {
      result.current.prime();
      void result.current.streamAudio({ text: "Hello there" });
    });
    await act(async () => {
      await tick();
    });

    expect(audio.src).toBe(SILENT_MP3);

    act(() => {
      audio.dispatchEvent(new Event("play"));
      audio.dispatchEvent(new Event("error"));
      audio.dispatchEvent(new Event("pause"));
      audio.dispatchEvent(new Event("ended"));
    });

    expect(result.current.status).toBe("processing");
    expect(statuses).toEqual(["processing"]);
    expect(statuses).not.toContain("error");
    unmount();
  });

  test("a cache-miss read-aloud never reports error and ends at readyToPlay", async () => {
    const body = buildMockNDJSONStream([{ text: "Hello" }]);

    globalThis.fetch = mock(async () => new Response(body)) as unknown as typeof fetch;
    const { result, statuses, unmount } = setup(audio);

    act(() => {
      result.current.prime();
    });
    // The primer misbehaves while the request is in flight.
    act(() => {
      void result.current.streamAudio({ text: TEXT() }).catch(() => {});
    });
    act(() => {
      audio.dispatchEvent(new Event("play"));
      audio.dispatchEvent(new Event("error"));
    });
    await act(async () => {
      await finishLoading(audio);
    });

    expect(statuses).not.toContain("error");
    expect(statuses).not.toContain("playing");
    expect(statuses[0]).toBe("processing");
    expect(statuses.at(-1)).toBe("readyToPlay");
    unmount();
  });

  test("a failed /api/ai/tts-v2 request reports error", async () => {
    globalThis.fetch = mock(
      async () => new Response("nope", { status: 500 })
    ) as unknown as typeof fetch;
    const { result, statuses, unmount } = setup(audio);

    await act(async () => {
      result.current.prime();
      await result.current.streamAudio({ text: TEXT() }).catch(() => {});
    });

    expect(result.current.status).toBe("error");
    expect(statuses.at(-1)).toBe("error");
    unmount();
  });

  test("a read-aloud revokes the previous read-aloud's blob URL", async () => {
    const body = buildMockNDJSONStream([{ text: "Hello" }]);

    globalThis.fetch = mock(async () => new Response(body)) as unknown as typeof fetch;
    const { result, unmount } = setup(audio);

    const readAloud = async () => {
      await act(async () => {
        result.current.prime();
        const pending = result.current.streamAudio({ text: TEXT() }).catch(() => {});

        await finishLoading(audio);
        await pending;
      });
    };

    await readAloud();
    expect(created).toBe(1);
    expect(revoked).toEqual([]);

    // The next tap primes (overwriting `audio.src`) before streaming: the first URL must go then.
    await act(async () => {
      result.current.prime();
    });
    expect(revoked).toEqual(["blob:test-1"]);

    unmount();
  });
});
