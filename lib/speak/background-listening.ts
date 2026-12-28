import type { VoiceTransport } from "./transport/voice-transport";

import { recordMicIntent } from "./mic-intent";

import { PERF_DURATIONS, PERF_PHASES } from "@/lib/perf/journeys";
import { reportSpeakBackgroundTiming } from "@/lib/perf/report";

const SAMPLE_RATE = 24_000;
const SETUP_TIMEOUT_MS = 8_000;
const WAKE_TIMEOUT_MS = 5_000;

export type BackgroundState =
  | "off"
  | "starting"
  | "learning"
  | "retry"
  | "waiting"
  | "sending"
  | "returning";

export type BackgroundControl = {
  state: BackgroundState;
  toggle: () => void;
  muted: boolean;
  setMuted: (muted: boolean) => void;
};

type GateEvent = {
  type: "ready" | "retry" | "accepted" | "rejected" | "closed";
  ms: number;
  revision: number;
};

export function createBackgroundListener({
  transport,
  startedAt,
  onState,
  onFailure,
}: {
  transport: VoiceTransport;
  startedAt: number;
  onState: (state: BackgroundState) => void;
  onFailure: () => void;
}) {
  const mic = transport.localStream!.getAudioTracks()[0]!;
  const setupStarted = performance.now();
  let context: AudioContext | undefined;
  let node: AudioWorkletNode | undefined;
  let filtered: MediaStreamTrack | undefined;
  let closed = false;
  let switching = false;
  let muted = mic.enabled === false;
  let blocked = false;
  let revision = 0;
  let learned = false;
  let acceptedAt: number | null = null;
  let stoppedAt: number | null = null;
  let awaitingReply = false;
  let playingAllowed = false;
  let responseReported = false;
  let turn = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function resetGate() {
    revision++;
    if (filtered) filtered.enabled = !muted && !blocked;
    node?.port.postMessage({ blocked: muted || blocked, revision, learned });
    if (learned) onState("waiting");
  }

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    mic.removeEventListener("ended", fail);
    mic.removeEventListener("mute", fail);
    if (node) {
      node.onprocessorerror = null;
      node.port.onmessage = null;
      node.port.close();
      node.disconnect();
    }
    filtered?.stop();
    if (context) {
      context.onstatechange = null;
      void context.close().catch(() => {});
    }
  }

  function fail() {
    if (closed) return;
    reportSpeakBackgroundTiming(PERF_PHASES.speakInterrupted, performance.now() - setupStarted);
    close();
    onFailure();
  }

  function handleGate({ data }: MessageEvent<GateEvent>) {
    if (closed || muted || blocked || switching || data.revision !== revision) return;
    switch (data.type) {
      case "ready":
        learned = true;
        onState("waiting");
        reportSpeakBackgroundTiming(PERF_DURATIONS.speakLearn, data.ms);
        break;
      case "retry":
        onState("retry");
        reportSpeakBackgroundTiming(PERF_PHASES.speakRejected, data.ms);
        break;
      case "accepted":
        acceptedAt = performance.now();
        stoppedAt = null;
        turn++;
        awaitingReply = true;
        playingAllowed = true;
        responseReported = false;
        reportSpeakBackgroundTiming(PERF_PHASES.speakCaptured, data.ms);
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (acceptedAt === null) return;
          reportSpeakBackgroundTiming(PERF_PHASES.speakFailed, performance.now() - acceptedAt);
          acceptedAt = null;
          awaitingReply = false;
          playingAllowed = false;
          resetGate();
        }, WAKE_TIMEOUT_MS);
        onState("sending");
        break;
      case "closed":
        onState("waiting");
        break;
      case "rejected":
        reportSpeakBackgroundTiming(PERF_PHASES.speakRejected, data.ms);
        break;
    }
  }

  async function timeOperation(
    phase:
      | typeof PERF_DURATIONS.speakWorklet
      | typeof PERF_DURATIONS.speakAttach
      | typeof PERF_DURATIONS.speakRestore,
    operation: Promise<void>
  ) {
    const start = performance.now();

    await operation;
    if (!closed) reportSpeakBackgroundTiming(phase, performance.now() - start);
  }

  async function start() {
    switching = true;
    onState("starting");
    // Silence the live sender synchronously, including while the worklet is downloading.
    mic.enabled = false;
    timer = setTimeout(fail, SETUP_TIMEOUT_MS);
    try {
      // A new document cannot recover the in-memory wake phrase, so no reload may rejoin.
      recordMicIntent(startedAt, "held");
      context = new AudioContext({ sampleRate: SAMPLE_RATE });
      mic.addEventListener("ended", fail);
      mic.addEventListener("mute", fail);
      await Promise.all([
        transport.replaceMicrophoneTrack!(null),
        context.resume(),
        timeOperation(
          PERF_DURATIONS.speakWorklet,
          context.audioWorklet.addModule("/audio/speak-background.js")
        ),
      ]);
      if (closed) return;

      const sink = context.createMediaStreamDestination();

      sink.channelCount = 1;
      filtered = sink.stream.getAudioTracks()[0]!;
      node = new AudioWorkletNode(context, "speak-background", {
        channelCount: 1,
        channelCountMode: "explicit",
        outputChannelCount: [1],
      });
      node.onprocessorerror = fail;
      node.port.onmessage = handleGate;
      context.createMediaStreamSource(transport.localStream!).connect(node).connect(sink);
      await timeOperation(PERF_DURATIONS.speakAttach, transport.replaceMicrophoneTrack!(filtered));
      if (closed) return;
      if (context.state !== "running" || mic.readyState === "ended" || mic.muted) return fail();

      context.onstatechange = () => {
        if (context?.state !== "running") fail();
      };
      clearTimeout(timer);
      switching = false;
      mic.enabled = !muted;
      resetGate();
      onState("learning");
      reportSpeakBackgroundTiming(PERF_DURATIONS.speakSetup, performance.now() - setupStarted);
    } catch {
      fail();
    }
  }

  return {
    start,
    close,
    get switching() {
      return switching;
    },

    get canRespond() {
      return !closed && awaitingReply;
    },
    get canPlay() {
      return !closed && playingAllowed;
    },
    get turn() {
      return turn;
    },
    expectToolReply(forTurn: number) {
      if (forTurn !== turn || closed) return false;
      awaitingReply = true;
      playingAllowed = true;

      return true;
    },
    async restore() {
      switching = true;
      onState("returning");
      mic.enabled = false;
      if (filtered) filtered.enabled = false;
      clearTimeout(timer);
      timer = setTimeout(fail, SETUP_TIMEOUT_MS);
      try {
        await timeOperation(PERF_DURATIONS.speakRestore, transport.replaceMicrophoneTrack!(mic));
        if (closed) return false;
        recordMicIntent(startedAt, muted ? "held" : "live");
        close();
        mic.enabled = !muted;

        return true;
      } catch {
        fail();

        return false;
      }
    },
    setMuted(value: boolean) {
      if (muted === value) return;
      muted = value;
      // Mute cancels an unacknowledged wake, even if its first audio is already queued.
      // Leave an acknowledged turn alone so the user can still hear the answer.
      if (muted && !switching && acceptedAt !== null) {
        clearTimeout(timer);
        acceptedAt = null;
        awaitingReply = false;
        playingAllowed = false;
      }
      mic.enabled = !switching && !muted;
      if (!switching) resetGate();
    },
    block(value: boolean) {
      if (blocked === value) return;
      blocked = value;
      if (!switching) resetGate();
    },
    speechStarted() {
      if (acceptedAt === null) return;
      clearTimeout(timer);
      reportSpeakBackgroundTiming(PERF_DURATIONS.speakHandoff, performance.now() - acceptedAt);
      acceptedAt = null;
    },
    speechStopped() {
      if (awaitingReply) stoppedAt = performance.now();
    },
    responseStarted() {
      if (stoppedAt !== null && !responseReported) {
        responseReported = true;
        reportSpeakBackgroundTiming(PERF_DURATIONS.speakResponse, performance.now() - stoppedAt);
      }
    },
    playbackStarted() {
      if (stoppedAt !== null) {
        reportSpeakBackgroundTiming(PERF_DURATIONS.speakPlayback, performance.now() - stoppedAt);
        stoppedAt = null;
      }
    },
    playbackStopped() {
      // A tool reply still to come may play after the words that introduced it.
      playingAllowed = awaitingReply;
    },
    responseFinished() {
      awaitingReply = false;
    },
  };
}
