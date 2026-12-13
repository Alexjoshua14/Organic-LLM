"use client";

import type { TTSStatus } from "@/hooks/use-tts";

import {
  useCallback,
  useEffect,
  useId,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type RefObject,
} from "react";
import {
  Cast,
  Gauge,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";

import {
  TTS_DEFAULT_VOLUME,
  TTS_PLAYBACK_RATES,
  TTS_SKIP_SECONDS,
  type TtsPlaybackRate,
} from "./tts-playback-timing";

import { glassPreview } from "@/components/design-system/primitives";
import { formatAudioSnippetTime } from "@/components/chat/gen-ui/blocks/audio-progress";
import { cn } from "@/lib/utils";

type TTSPlaybackBarProps = {
  audioRef: RefObject<HTMLAudioElement | null>;
  status: TTSStatus;
  onPlay: () => void;
  onPause: () => void;
  onStop: () => void;
  /** iOS WebKit: first play after async TTS must come from a user gesture. */
  deferPlaybackToUserGesture?: boolean;
};

type AudioWithSink = HTMLAudioElement & {
  setSinkId?: (sinkId: string) => Promise<void>;
  sinkId?: string;
  webkitShowPlaybackTargetPicker?: () => void;
};

function nextRate(current: number): TtsPlaybackRate {
  const idx = TTS_PLAYBACK_RATES.findIndex((rate) => Math.abs(rate - current) < 0.01);
  const nextIdx = idx < 0 ? 1 : (idx + 1) % TTS_PLAYBACK_RATES.length;

  return TTS_PLAYBACK_RATES[nextIdx] ?? 1;
}

function volumeIcon(volume: number, muted: boolean) {
  if (muted || volume === 0) return VolumeX;
  if (volume < 0.5) return Volume1;

  return Volume2;
}

/**
 * Compact glass transport for message / selection TTS — live-voice-bar presence with
 * play/pause, seek, skip, volume, speed, output, and dismiss. Native chrome stays hidden.
 */
export function TTSPlaybackBar({
  audioRef,
  status,
  onPlay,
  onPause,
  onStop,
  deferPlaybackToUserGesture = false,
}: TTSPlaybackBarProps) {
  const seekId = useId();
  const volumeId = useId();
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(TTS_DEFAULT_VOLUME);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState<TtsPlaybackRate>(1);
  const [outputHint, setOutputHint] = useState<string | null>(null);

  const isPlaying = status === "playing";
  const isBusy = status === "processing";
  const canTransport =
    status === "playing" ||
    status === "paused" ||
    status === "readyToPlay" ||
    status === "complete" ||
    (deferPlaybackToUserGesture && status !== "processing" && status !== "error");

  const syncFromElement = useCallback(() => {
    const el = audioRef.current;

    if (!el) return;
    setCurrentTime(Number.isFinite(el.currentTime) ? el.currentTime : 0);
    if (Number.isFinite(el.duration) && el.duration > 0) {
      setDuration(el.duration);
    }
    setVolume(Number.isFinite(el.volume) ? el.volume : TTS_DEFAULT_VOLUME);
    setMuted(Boolean(el.muted));
    const elRate = el.playbackRate;

    if (TTS_PLAYBACK_RATES.some((candidate) => Math.abs(candidate - elRate) < 0.01)) {
      setRate(elRate as TtsPlaybackRate);
    }
  }, [audioRef]);

  useEffect(() => {
    const el = audioRef.current;

    if (!el) return;
    syncFromElement();

    const onTime = () => syncFromElement();
    const onMeta = () => syncFromElement();

    el.addEventListener("timeupdate", onTime);
    el.addEventListener("durationchange", onMeta);
    el.addEventListener("loadedmetadata", onMeta);
    el.addEventListener("volumechange", onMeta);
    el.addEventListener("ratechange", onMeta);
    el.addEventListener("play", onMeta);
    el.addEventListener("pause", onMeta);
    el.addEventListener("ended", onMeta);

    return () => {
      el.removeEventListener("timeupdate", onTime);
      el.removeEventListener("durationchange", onMeta);
      el.removeEventListener("loadedmetadata", onMeta);
      el.removeEventListener("volumechange", onMeta);
      el.removeEventListener("ratechange", onMeta);
      el.removeEventListener("play", onMeta);
      el.removeEventListener("pause", onMeta);
      el.removeEventListener("ended", onMeta);
    };
  }, [audioRef, syncFromElement, status]);

  const seekBy = useCallback(
    (delta: number) => {
      const el = audioRef.current;

      if (!el) return;
      const known =
        (Number.isFinite(el.duration) && el.duration > 0 && el.duration) ||
        (Number.isFinite(duration) && duration > 0 && duration) ||
        null;
      const next = Math.max(
        0,
        known === null ? el.currentTime + delta : Math.min(known, el.currentTime + delta)
      );

      el.currentTime = next;
      setCurrentTime(next);
    },
    [audioRef, duration]
  );

  const handleSeek = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const el = audioRef.current;
      const next = Number(event.target.value);

      if (!el || !Number.isFinite(next)) return;
      el.currentTime = next;
      setCurrentTime(next);
    },
    [audioRef]
  );

  const handleVolume = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const el = audioRef.current;
      const next = Number(event.target.value);

      if (!el || !Number.isFinite(next)) return;
      el.volume = next;
      el.muted = next === 0;
      setVolume(next);
      setMuted(next === 0);
    },
    [audioRef]
  );

  const toggleMute = useCallback(() => {
    const el = audioRef.current;

    if (!el) return;
    el.muted = !el.muted;
    setMuted(el.muted);
  }, [audioRef]);

  const cycleRate = useCallback(() => {
    const el = audioRef.current;

    if (!el) return;
    const next = nextRate(el.playbackRate || rate);

    el.playbackRate = next;
    setRate(next);
  }, [audioRef, rate]);

  const handleOutput = useCallback(async () => {
    const el = audioRef.current as AudioWithSink | null;

    if (!el) return;
    setOutputHint(null);

    if (typeof el.webkitShowPlaybackTargetPicker === "function") {
      try {
        el.webkitShowPlaybackTargetPicker();

        return;
      } catch {
        // Fall through to sink enumeration.
      }
    }

    if (typeof el.setSinkId === "function" && navigator.mediaDevices?.enumerateDevices) {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const outputs = devices.filter((device) => device.kind === "audiooutput");

        if (outputs.length <= 1) {
          setOutputHint("System default output");

          return;
        }
        const current = el.sinkId ?? "default";
        const idx = Math.max(
          0,
          outputs.findIndex((device) => device.deviceId === current)
        );
        const next = outputs[(idx + 1) % outputs.length];

        if (!next) return;
        await el.setSinkId(next.deviceId);
        setOutputHint(next.label || "Output changed");
      } catch {
        setOutputHint("Output locked by the browser");
      }

      return;
    }

    setOutputHint("Uses system audio output");
  }, [audioRef]);

  const togglePlay = useCallback(() => {
    if (isPlaying) {
      onPause();

      return;
    }
    onPlay();
  }, [isPlaying, onPause, onPlay]);

  // Unknown / 0 duration must not treat the track as finished (was 0:11/0:00 with thumb at end).
  const hasKnownDuration = Number.isFinite(duration) && duration > 0;
  const seekMax = hasKnownDuration ? duration : 0;
  const progressPct = hasKnownDuration
    ? Math.min(100, Math.max(0, (currentTime / duration) * 100))
    : 0;
  const VolumeIcon = volumeIcon(volume, muted);
  const canSeek = canTransport && !isBusy && hasKnownDuration;

  return (
    <div
      aria-label="Read aloud player"
      className={cn(
        "relative flex h-8 w-full max-w-2xl items-center gap-inline-sm overflow-hidden rounded-xl px-inset-sm",
        "text-foreground organic-focus-scope"
      )}
      data-tts-playback-bar=""
      role="group"
    >
      <div
        aria-hidden="true"
        className={cn(
          glassPreview({ depth: "floating", border: "all" }),
          "pointer-events-none absolute inset-0 rounded-[inherit]"
        )}
      />

      <button
        type="button"
        className={cn(
          "relative inline-flex size-7 shrink-0 items-center justify-center rounded-md",
          "text-foreground/80 organic-focus organic-lumen-interactive",
          "disabled:opacity-40"
        )}
        aria-label={`Skip back ${TTS_SKIP_SECONDS} seconds`}
        disabled={!canTransport || isBusy}
        onClick={() => seekBy(-TTS_SKIP_SECONDS)}
      >
        <SkipBack className="size-3.5" aria-hidden />
      </button>

      <button
        type="button"
        className={cn(
          "relative inline-flex size-7 shrink-0 items-center justify-center rounded-md",
          "text-foreground organic-focus organic-lumen-interactive",
          "disabled:opacity-40"
        )}
        aria-label={isPlaying ? "Pause" : "Play"}
        disabled={isBusy && !deferPlaybackToUserGesture}
        onClick={togglePlay}
      >
        {isPlaying ? (
          <Pause className="size-3.5" aria-hidden />
        ) : (
          <Play className="size-3.5" aria-hidden />
        )}
      </button>

      <button
        type="button"
        className={cn(
          "relative inline-flex size-7 shrink-0 items-center justify-center rounded-md",
          "text-foreground/80 organic-focus organic-lumen-interactive",
          "disabled:opacity-40"
        )}
        aria-label={`Skip forward ${TTS_SKIP_SECONDS} seconds`}
        disabled={!canTransport || isBusy}
        onClick={() => seekBy(TTS_SKIP_SECONDS)}
      >
        <SkipForward className="size-3.5" aria-hidden />
      </button>

      <button
        type="button"
        className={cn(
          "relative inline-flex size-7 shrink-0 items-center justify-center rounded-md",
          "text-foreground/80 organic-focus organic-lumen-interactive",
          "disabled:opacity-40"
        )}
        aria-label="Restart from beginning"
        disabled={!canTransport || isBusy}
        onClick={() => {
          const el = audioRef.current;

          if (!el) return;
          el.currentTime = 0;
          setCurrentTime(0);
          if (!isPlaying) onPlay();
        }}
      >
        <RotateCcw className="size-3.5" aria-hidden />
      </button>

      <span className="relative shrink-0 text-2xs tabular-nums text-muted-foreground">
        {formatAudioSnippetTime(currentTime)}
      </span>

      <input
        id={seekId}
        type="range"
        aria-label="Seek"
        aria-valuetext={
          hasKnownDuration ? undefined : `${formatAudioSnippetTime(currentTime)}, duration unknown`
        }
        min={0}
        max={seekMax}
        step="any"
        value={hasKnownDuration ? Math.min(currentTime, seekMax) : 0}
        disabled={!canSeek}
        onChange={handleSeek}
        style={{ "--tts-seek-progress": `${progressPct}%` } as CSSProperties}
        className={cn(
          "relative h-1.5 min-w-0 flex-1 cursor-pointer appearance-none rounded-full",
          "bg-[linear-gradient(to_right,var(--foreground)_var(--tts-seek-progress),var(--border)_var(--tts-seek-progress))]",
          "organic-focus",
          "[&::-webkit-slider-thumb]:size-3 [&::-webkit-slider-thumb]:appearance-none",
          "[&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-foreground",
          "[&::-moz-range-thumb]:size-3 [&::-moz-range-thumb]:rounded-full",
          "[&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-foreground",
          "disabled:opacity-40"
        )}
      />

      <span className="relative shrink-0 text-2xs tabular-nums text-muted-foreground">
        {hasKnownDuration ? formatAudioSnippetTime(duration) : "–:––"}
      </span>

      <button
        type="button"
        className={cn(
          "relative inline-flex size-7 shrink-0 items-center justify-center rounded-md",
          "text-foreground/80 organic-focus organic-lumen-interactive"
        )}
        aria-label={muted ? "Unmute" : "Mute"}
        aria-pressed={muted}
        onClick={toggleMute}
      >
        <VolumeIcon className="size-3.5" aria-hidden />
      </button>

      <input
        id={volumeId}
        type="range"
        aria-label="Volume"
        min={0}
        max={1}
        step={0.05}
        value={muted ? 0 : volume}
        onChange={handleVolume}
        className={cn(
          "relative h-1 w-10 cursor-pointer appearance-none rounded-full sm:w-12",
          "bg-border organic-focus",
          "[&::-webkit-slider-thumb]:size-2.5 [&::-webkit-slider-thumb]:appearance-none",
          "[&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-foreground",
          "[&::-moz-range-thumb]:size-2.5 [&::-moz-range-thumb]:rounded-full",
          "[&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-foreground"
        )}
      />

      <button
        type="button"
        className={cn(
          "relative inline-flex size-7 shrink-0 items-center justify-center rounded-md",
          "text-foreground/80 organic-focus organic-lumen-interactive"
        )}
        aria-label={outputHint ?? "Choose audio output"}
        title={outputHint ?? "Audio output"}
        onClick={() => void handleOutput()}
      >
        <Cast className="size-3.5" aria-hidden />
      </button>

      <button
        type="button"
        className={cn(
          "relative inline-flex h-7 min-w-7 shrink-0 items-center justify-center gap-0.5 rounded-md px-1",
          "text-2xs tabular-nums text-foreground/80 organic-focus organic-lumen-interactive"
        )}
        aria-label={`Playback speed ${rate}×`}
        onClick={cycleRate}
      >
        <Gauge className="size-3.5" aria-hidden />
        <span>{rate === 1 ? "1×" : `${rate}×`}</span>
      </button>

      <button
        type="button"
        className={cn(
          "relative inline-flex size-7 shrink-0 items-center justify-center rounded-md",
          "text-foreground/80 organic-focus organic-lumen-interactive"
        )}
        aria-label="Stop playback"
        onClick={onStop}
      >
        <X className="size-3.5" aria-hidden />
      </button>

      {outputHint ? (
        <span className="sr-only" role="status">
          {outputHint}
        </span>
      ) : null}
      {isBusy ? (
        <span className="sr-only" role="status">
          Loading audio
        </span>
      ) : null}
    </div>
  );
}
