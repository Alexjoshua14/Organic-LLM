import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent } from "@testing-library/react";
import { useRef } from "react";

import { render } from "../helpers/render";

import { TTSPlaybackBar } from "@/components/tts/tts-playback-bar";
import { TTS_PLAYBACK_RATES, TTS_SKIP_SECONDS } from "@/components/tts/tts-playback-timing";
import type { TTSStatus } from "@/hooks/use-tts";

function Harness({
  status = "paused",
  onPlay = () => {},
  onPause = () => {},
  onStop = () => {},
  setup,
}: {
  status?: TTSStatus;
  onPlay?: () => void;
  onPause?: () => void;
  onStop?: () => void;
  setup?: (audio: HTMLAudioElement) => void;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  return (
    <>
      {/* eslint-disable-next-line jsx-a11y/media-has-caption -- synthetic harness */}
      <audio
        ref={(el) => {
          audioRef.current = el;
          if (el) {
            Object.defineProperty(el, "duration", { configurable: true, get: () => 100 });
            Object.defineProperty(el, "currentTime", {
              configurable: true,
              get: () => (el as HTMLAudioElement & { _t?: number })._t ?? 40,
              set: (value: number) => {
                (el as HTMLAudioElement & { _t?: number })._t = value;
              },
            });
            el.volume = 1;
            el.playbackRate = 1;
            setup?.(el);
          }
        }}
      />
      <TTSPlaybackBar
        audioRef={audioRef}
        status={status}
        onPause={onPause}
        onPlay={onPlay}
        onStop={onStop}
      />
    </>
  );
}

describe("TTSPlaybackBar", () => {
  afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
  });

  test("renders glass transport with play, seek, volume, speed, output, and stop", () => {
    const view = render(<Harness />);

    expect(view.getByRole("group", { name: "Read aloud player" })).toBeTruthy();
    expect(view.getByRole("button", { name: "Play" })).toBeTruthy();
    expect(view.getByRole("slider", { name: "Seek" })).toBeTruthy();
    expect(view.getByRole("slider", { name: "Volume" })).toBeTruthy();
    expect(view.getByRole("button", { name: "Playback speed 1×" })).toBeTruthy();
    expect(view.getByRole("button", { name: "Choose audio output" })).toBeTruthy();
    expect(view.getByRole("button", { name: "Stop playback" })).toBeTruthy();
  });

  test("a failed request shows an error and keeps Play from firing", () => {
    const onPlay = mock(() => {});
    const view = render(<Harness status="error" onPlay={onPlay} />);

    expect(view.getByRole("alert").textContent).toContain("Couldn't load the audio");
    expect((view.getByRole("button", { name: "Play" }) as HTMLButtonElement).disabled).toBe(true);
  });

  test("play and pause call the provided handlers", () => {
    const onPlay = mock(() => {});
    const onPause = mock(() => {});
    const view = render(<Harness status="paused" onPause={onPause} onPlay={onPlay} />);

    fireEvent.click(view.getByRole("button", { name: "Play" }));
    expect(onPlay).toHaveBeenCalledTimes(1);

    cleanup();
    const playing = render(<Harness status="playing" onPause={onPause} onPlay={onPlay} />);
    fireEvent.click(playing.getByRole("button", { name: "Pause" }));
    expect(onPause).toHaveBeenCalledTimes(1);
  });

  test("skip moves currentTime by TTS_SKIP_SECONDS", () => {
    let audio: HTMLAudioElement | null = null;
    const view = render(
      <Harness
        setup={(el) => {
          audio = el;
        }}
      />
    );

    fireEvent.click(view.getByRole("button", { name: `Skip forward ${TTS_SKIP_SECONDS} seconds` }));
    expect(audio?.currentTime).toBe(40 + TTS_SKIP_SECONDS);

    fireEvent.click(view.getByRole("button", { name: `Skip back ${TTS_SKIP_SECONDS} seconds` }));
    expect(audio?.currentTime).toBe(40);
  });

  test("speed cycles through TTS_PLAYBACK_RATES", () => {
    let audio: HTMLAudioElement | null = null;
    const view = render(
      <Harness
        setup={(el) => {
          audio = el;
        }}
      />
    );
    const speed = view.getByRole("button", { name: "Playback speed 1×" });

    fireEvent.click(speed);
    expect(audio?.playbackRate).toBe(TTS_PLAYBACK_RATES[2] ?? 1.25);
  });

  test("stop dismisses playback", () => {
    const onStop = mock(() => {});
    const view = render(<Harness onStop={onStop} />);

    fireEvent.click(view.getByRole("button", { name: "Stop playback" }));
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  test("unknown duration keeps the seek thumb at the start, not the end", () => {
    const view = render(
      <Harness
        setup={(el) => {
          Object.defineProperty(el, "duration", { configurable: true, get: () => NaN });
          Object.defineProperty(el, "currentTime", {
            configurable: true,
            get: () => 11,
            set: () => {},
          });
        }}
      />
    );
    const seek = view.getByRole("slider", { name: "Seek" }) as HTMLInputElement;

    expect(seek.value).toBe("0");
    expect(seek.max).toBe("0");
    expect(seek.disabled).toBe(true);
    expect(view.getByText("–:––")).toBeTruthy();
    expect(view.getByText("0:11")).toBeTruthy();
  });
});
