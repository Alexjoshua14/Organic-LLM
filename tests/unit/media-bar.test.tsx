import { afterEach, describe, expect, test } from "bun:test";
import { cleanup } from "@testing-library/react";
import { createRef } from "react";

import { render } from "../helpers/render";

import { MediaBarPresence } from "@/components/media-bar/media-bar-presence";
import { TTSPlaybackBar } from "@/components/tts/tts-playback-bar";
import { CoreInputVoiceDrawerSlot } from "@/components/voice/core-input-voice-drawer-slot";
import { VoiceBarSurface } from "@/components/voice/voice-bar-surface";
import { VoiceLiveBar } from "@/components/voice/voice-live-bar";

const noop = () => {};

function LiveBar(props: { paused?: boolean; connecting?: boolean; attached?: boolean }) {
  return (
    <VoiceLiveBar
      connecting={false}
      localStream={null}
      phase="idle"
      remoteStream={null}
      startedAt={null}
      onEnd={noop}
      onResume={noop}
      {...props}
    />
  );
}

function Player({ attached }: { attached?: boolean }) {
  return (
    <TTSPlaybackBar
      attached={attached}
      audioRef={createRef<HTMLAudioElement>()}
      status="paused"
      onPause={noop}
      onPlay={noop}
      onStop={noop}
    />
  );
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("one shell for both bars", () => {
  test.each([true, false])("same shape and height classes, attached=%s", (attached) => {
    const shellClasses = (ui: React.ReactElement) => {
      const view = render(ui);
      const shell = view.container.querySelector("[data-media-bar-shell]")!;
      // The container query names differ; everything else about the shell must not.
      const classes = [...shell.classList].filter((name) => !name.startsWith("@container"));
      const kind = shell.getAttribute("data-media-bar-shell");

      view.unmount();

      return { classes, kind };
    };

    expect(shellClasses(<Player attached={attached} />)).toEqual(
      shellClasses(<LiveBar attached={attached} />)
    );
  });

  test("the voice surface draws its own edge only outside the shell", () => {
    // The subagent card's Speak bar uses the surface without the shell and has no edge of its own.
    const fallbackClasses = (ui: React.ReactElement) => {
      const view = render(ui);
      const classes = [...view.container.querySelector("[data-voice-bar-fallback]")!.classList];

      view.unmount();

      return classes;
    };

    expect(fallbackClasses(<VoiceBarSurface glass={false} />)).toContain("border-border/45");
    expect(fallbackClasses(<LiveBar paused />)).toContain("border-0");
  });

  test("each bar keeps its own role and name", () => {
    const view = render(
      <>
        <Player />
        <LiveBar paused />
      </>
    );

    expect(view.getByRole("group", { name: "Read aloud player" })).toBeTruthy();
    expect(view.container.querySelector("[data-voice-live-bar][role='status']")).toBeTruthy();
  });

  test("the drawer never hides its bar from assistive tech", () => {
    // A paused or connecting call used to sit in an aria-hidden slot, Resume and End included.
    const view = render(<CoreInputVoiceDrawerSlot />);

    expect(
      view.container.querySelector("[data-core-input-media-drawer]")!.hasAttribute("aria-hidden")
    ).toBe(false);
  });
});

describe("focus when a bar closes", () => {
  function closeWithFocusInside(opener: HTMLElement) {
    document.body.append(opener);
    opener.focus();
    const tree = (show: boolean) => (
      <MediaBarPresence show={show}>
        <button type="button">Stop</button>
      </MediaBarPresence>
    );
    const view = render(tree(true));

    view.getByRole("button", { name: "Stop" }).focus();
    view.rerender(tree(false));

    return view;
  }

  test("returns to what opened it, and the closing bar is inert", () => {
    const opener = document.createElement("button");
    const view = closeWithFocusInside(opener);

    expect(document.activeElement).toBe(opener);
    // jsdom never finishes the slide; the browser specs check that the bar leaves.
    expect(view.getByText("Stop").parentElement!.inert).toBe(true);
  });

  test("does not open the keyboard on a touch screen", () => {
    const matchMedia = window.matchMedia;

    window.matchMedia = ((query: string) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      addEventListener: noop,
      removeEventListener: noop,
      addListener: noop,
      removeListener: noop,
    })) as unknown as typeof window.matchMedia;

    try {
      const field = document.createElement("textarea");

      closeWithFocusInside(field);
      expect(document.activeElement).not.toBe(field);
    } finally {
      window.matchMedia = matchMedia;
    }
  });
});
