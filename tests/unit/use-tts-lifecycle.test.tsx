import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, renderHook } from "@testing-library/react";

import {
  FakeMediaSource,
  finishPlayback,
  flush,
  installControlledSpeechFetch,
  installFakeMediaElement,
  installFakeMediaSource,
  mediaCalls,
  rejectNextPlay,
  uninstallFakeMediaElement,
  until,
  untilRequests,
} from "../helpers/fake-media";
import { ensureDom } from "../helpers/render";

import { useTTS, type TTSError, type TTSStatus } from "@/hooks/use-tts";

ensureDom();

const realCreateObjectURL = URL.createObjectURL;
const realRevokeObjectURL = URL.revokeObjectURL;

// The TTS audio cache persists in this process; a repeated text would be a cache hit.
let textCounter = 0;
const TEXT = () => `Lifecycle passage ${++textCounter}`;

function setup() {
  const audio = document.createElement("audio");

  document.body.appendChild(audio);
  const statuses: TTSStatus[] = [];
  const errors: TTSError[] = [];
  let ended = 0;
  const view = renderHook(() =>
    useTTS({
      audioRef: { current: audio },
      autoplay: true,
      showNativeControls: false,
      onStatusChange: (status) => statuses.push(status),
      onEnded: () => {
        ended += 1;
      },
      onError: (error) => errors.push(error),
    })
  );

  return { audio, statuses, errors, ended: () => ended, ...view };
}

describe("useTTS read-aloud lifetime", () => {
  let speech: ReturnType<typeof installControlledSpeechFetch>;
  let created = 0;

  beforeEach(() => {
    installFakeMediaElement();
    speech = installControlledSpeechFetch();
    created = 0;
    URL.createObjectURL = () => `blob:test-${++created}`;
    URL.revokeObjectURL = () => {};
  });

  afterEach(() => {
    speech.restore();
    uninstallFakeMediaElement();
    URL.createObjectURL = realCreateObjectURL;
    URL.revokeObjectURL = realRevokeObjectURL;
    document.body.innerHTML = "";
  });

  describe("MediaSource path (desktop Safari, Chrome)", () => {
    let restoreMediaSource: () => void;

    beforeEach(() => {
      restoreMediaSource = installFakeMediaSource();
    });
    afterEach(() => restoreMediaSource());

    test("stays playing when the download finishes while audio is still playing", async () => {
      const { result, audio, unmount } = setup();

      act(() => {
        void result.current.streamAudio({ text: TEXT() });
      });
      await act(() => untilRequests(speech, 1));

      const body = speech.requests[0]!.stream();

      await act(() => until(() => FakeMediaSource.instances.length > 0, "MediaSource"));
      act(() => FakeMediaSource.instances[0]!.open());
      // Enough audio buffers to start playback before the download is done.
      await act(async () => {
        body.push("First words of a long passage");
        await flush();
      });
      expect(mediaCalls(audio).paused).toBe(false);
      expect(result.current.status).toBe("playing");

      // The rest of the passage arrives while it is being spoken.
      await act(async () => {
        body.push("and the rest of it");
        body.close();
        await flush(10);
      });

      expect(mediaCalls(audio).paused).toBe(false);
      expect(result.current.status).toBe("playing");
      unmount();
    });

    test("Safari refuses autoplay: reports playback-blocked and stays loaded, not stuck", async () => {
      const { result, audio, errors, unmount } = setup();

      rejectNextPlay("NotAllowedError");
      act(() => {
        void result.current.streamAudio({ text: TEXT() });
      });
      await act(() => untilRequests(speech, 1));
      const body = speech.requests[0]!.stream();

      await act(() => until(() => FakeMediaSource.instances.length > 0, "MediaSource"));
      act(() => FakeMediaSource.instances[0]!.open());
      await act(async () => {
        body.push("A passage the browser will not start on its own");
        await until(() => errors.length > 0, "playback-blocked");
        body.close();
        await flush(10);
      });

      expect(errors).toEqual([{ kind: "playback-blocked" }]);
      expect(mediaCalls(audio).paused).toBe(true);
      expect(result.current.status).not.toBe("error");

      // A tap (play()) starts it.
      act(() => result.current.play());
      expect(result.current.status).toBe("playing");
      unmount();
    });

    test("Stop while streaming: no late play once the download finishes", async () => {
      const { result, audio, unmount } = setup();

      act(() => {
        void result.current.streamAudio({ text: TEXT() });
      });
      await act(() => untilRequests(speech, 1));
      const body = speech.requests[0]!.stream();

      await act(() => until(() => FakeMediaSource.instances.length > 0, "MediaSource"));
      act(() => FakeMediaSource.instances[0]!.open());

      await act(async () => {
        await result.current.close();
      });
      const playsAtStop = mediaCalls(audio).playCalls;

      await act(async () => {
        body.push("Words that arrive after Stop");
        await flush(10);
      });

      expect(mediaCalls(audio).playCalls).toBe(playsAtStop);
      expect(mediaCalls(audio).paused).toBe(true);
      expect(result.current.status).toBe("ready");
      unmount();
    });
  });

  describe("blob path (iOS Safari)", () => {
    test("Stop while the request is in flight cancels it: nothing plays later", async () => {
      const { result, audio, statuses, unmount } = setup();

      act(() => {
        void result.current.streamAudio({ text: TEXT() });
      });
      await act(() => untilRequests(speech, 1));
      const request = speech.requests[0]!;

      await act(async () => {
        await result.current.close();
      });

      expect(request.signal?.aborted).toBe(true);

      // A response that still lands must not reach the element.
      await act(async () => {
        request.respond();
        await flush(10);
        audio.dispatchEvent(new Event("loadedmetadata"));
        await flush();
      });

      expect(mediaCalls(audio).playCalls).toBe(0);
      expect(audio.src.startsWith("blob:")).toBe(false);
      expect(result.current.status).toBe("ready");
      expect(statuses).not.toContain("error");
      unmount();
    });

    test("unmount mid-request aborts it", async () => {
      const { result, unmount } = setup();

      act(() => {
        void result.current.streamAudio({ text: TEXT() });
      });
      await act(() => untilRequests(speech, 1));
      unmount();

      expect(speech.requests[0]!.signal?.aborted).toBe(true);
    });

    test("a second stream supersedes the first", async () => {
      const { result, audio, unmount } = setup();

      act(() => {
        void result.current.streamAudio({ text: TEXT() });
      });
      await act(() => untilRequests(speech, 1));
      act(() => {
        void result.current.streamAudio({ text: TEXT() });
      });
      await act(() => untilRequests(speech, 2));

      expect(speech.requests).toHaveLength(2);
      expect(speech.requests[0]!.signal?.aborted).toBe(true);
      expect(speech.requests[1]!.signal?.aborted).toBe(false);
      void audio;
      unmount();
    });

    test("an HTTP failure reports error with its status", async () => {
      const { result, errors, statuses, unmount } = setup();

      act(() => {
        void result.current.streamAudio({ text: TEXT() });
      });
      await act(() => untilRequests(speech, 1));
      await act(async () => {
        speech.requests[0]!.fail(429);
        await until(() => statuses.at(-1) === "error", "error status");
      });

      expect(result.current.status).toBe("error");
      expect(statuses.at(-1)).toBe("error");
      expect(errors).toEqual([{ kind: "http", httpStatus: 429 }]);
      unmount();
    });

    test("a network failure reports error instead of hanging in processing", async () => {
      const { result, errors, unmount } = setup();

      let settled = false;

      act(() => {
        // The hook re-throws after reporting (callers such as the message dock catch it).
        void result.current.streamAudio({ text: TEXT() }).then(
          () => (settled = true),
          () => (settled = true)
        );
      });
      await act(() => untilRequests(speech, 1));
      await act(async () => {
        speech.requests[0]!.reject();
        await until(() => settled, "streamAudio to settle");
      });

      expect(settled).toBe(true);
      expect(result.current.status).toBe("error");
      expect(errors).toEqual([{ kind: "network" }]);
      unmount();
    });

    test("reports the end of playback once through onEnded", async () => {
      const { result, audio, ended, unmount } = setup();

      act(() => {
        void result.current.streamAudio({ text: TEXT() });
      });
      await act(() => untilRequests(speech, 1));
      await act(async () => {
        speech.requests[0]!.respond();
        await flush(10);
        audio.dispatchEvent(new Event("loadedmetadata"));
        await flush();
      });

      expect(result.current.status).toBe("playing");

      act(() => finishPlayback(audio));

      expect(ended()).toBe(1);
      expect(result.current.status).toBe("complete");
      unmount();
    });
  });
});
