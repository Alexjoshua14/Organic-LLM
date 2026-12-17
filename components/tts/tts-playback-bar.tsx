"use client";

import type { TTSStatus } from "@/hooks/use-tts";

import { useCallback, useEffect, useState, type ChangeEvent, type RefObject } from "react";
import {
  Cast,
  Gauge,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  RotateCw,
  SlidersHorizontal,
  LoaderCircle,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Popover } from "radix-ui";

import {
  TTS_DEFAULT_VOLUME,
  TTS_PLAYBACK_RATES,
  TTS_SKIP_SECONDS,
  type TtsPlaybackRate,
} from "./tts-playback-timing";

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
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(TTS_DEFAULT_VOLUME);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState<TtsPlaybackRate>(1);
  const [outputHint, setOutputHint] = useState<string | null>(null);

  const isPlaying = status === "playing";
  const isBusy = status === "processing";
  const isError = status === "error";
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
    setDuration(Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0);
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

  const control =
    "relative inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-foreground/85 organic-focus organic-lumen-interactive disabled:opacity-40";
  const skip = (forward: boolean) => {
    const Icon = forward ? RotateCw : RotateCcw;

    return (
      <button
        type="button"
        className={control}
        aria-label={(forward ? "Skip forward " : "Skip back ") + TTS_SKIP_SECONDS + " seconds"}
        disabled={!canTransport || isBusy}
        onClick={() => seekBy(forward ? TTS_SKIP_SECONDS : -TTS_SKIP_SECONDS)}
      >
        <Icon className="size-5" aria-hidden />
        <span aria-hidden className="absolute text-2xs tabular-nums font-medium">
          {TTS_SKIP_SECONDS}
        </span>
      </button>
    );
  };
  const restart = (
    <button
      type="button"
      className={control}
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
      <SkipBack className="size-4" aria-hidden />
    </button>
  );
  const audioControls = (
    <>
      <button
        type="button"
        className={control}
        aria-label={muted ? "Unmute" : "Mute"}
        aria-pressed={muted}
        onClick={toggleMute}
      >
        <VolumeIcon className="size-4" aria-hidden />
      </button>
      <input
        type="range"
        aria-label="Volume"
        min={0}
        max={1}
        step={0.05}
        value={muted ? 0 : volume}
        onChange={handleVolume}
        className="relative h-11 w-16 min-w-0 shrink-0 cursor-pointer accent-foreground organic-focus"
      />
      <button
        type="button"
        className={control}
        aria-label={outputHint ?? "Choose audio output"}
        onClick={() => void handleOutput()}
      >
        <Cast className="size-4" aria-hidden />
      </button>
    </>
  );
  const rateButton = (
    <button
      type="button"
      className="relative inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-xl px-1 text-xs tabular-nums font-medium text-foreground organic-focus organic-lumen-interactive"
      aria-label={"Playback speed " + rate + "×"}
      onClick={cycleRate}
    >
      <Gauge className="size-4" aria-hidden />
      <span>{rate}×</span>
    </button>
  );

  return (
    <div
      aria-label="Read aloud player"
      className="@container/tts relative w-full min-w-0 max-w-2xl text-foreground organic-focus-scope"
      data-tts-playback-bar=""
      role="group"
    >
      <div className="relative isolate flex min-w-0 items-center rounded-2xl border border-border/60 bg-card/95 text-card-foreground shadow-sm backdrop-blur-xl">
        <div className="hidden @sm/tts:contents">{skip(false)}</div>
        <button
          type="button"
          className={cn(control, "text-foreground")}
          aria-label={isPlaying ? "Pause" : "Play"}
          disabled={(isBusy && !deferPlaybackToUserGesture) || isError}
          onClick={togglePlay}
        >
          {isBusy ? (
            <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />
          ) : isPlaying ? (
            <Pause className="size-4 fill-current" aria-hidden />
          ) : (
            <Play className="size-4 fill-current" aria-hidden />
          )}
        </button>
        <div className="hidden @sm/tts:contents">{skip(true)}</div>
        <div className="hidden @xl/tts:contents">{restart}</div>
        {isError ? (
          <p role="alert" className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            Couldn&apos;t load the audio. Close this and try again.
          </p>
        ) : null}
        <div
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 text-xs tabular-nums text-muted-foreground",
            isError && "hidden"
          )}
        >
          <span className="hidden @3xs/tts:inline">{formatAudioSnippetTime(currentTime)}</span>
          <div className="relative flex h-11 min-w-0 flex-1 items-center">
            <div
              aria-hidden
              className="pointer-events-none h-1 w-full overflow-hidden rounded-full bg-foreground/15"
            >
              <div
                className="h-full origin-left rounded-full bg-foreground"
                style={{ transform: "scaleX(" + progressPct / 100 + ")" }}
              />
            </div>
            <input
              type="range"
              aria-label="Seek"
              aria-valuetext={
                formatAudioSnippetTime(currentTime) +
                (hasKnownDuration
                  ? " of " + formatAudioSnippetTime(duration)
                  : ", duration unknown")
              }
              min={0}
              max={seekMax}
              step="any"
              value={hasKnownDuration ? Math.min(currentTime, seekMax) : 0}
              disabled={!canSeek}
              onChange={handleSeek}
              className={cn(
                "absolute inset-0 h-full w-full min-w-0 cursor-pointer appearance-none rounded-lg bg-transparent organic-focus disabled:cursor-default",
                "[&::-webkit-slider-thumb]:size-3 [&::-webkit-slider-thumb]:appearance-none",
                "[&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-foreground",
                "[&::-moz-range-thumb]:size-3 [&::-moz-range-thumb]:rounded-full",
                "[&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-foreground",
                !hasKnownDuration && "opacity-0"
              )}
            />
          </div>
          <span className="hidden @2xs/tts:inline">
            {hasKnownDuration ? formatAudioSnippetTime(duration) : "–:––"}
          </span>
        </div>
        <div className="hidden @xl/tts:contents">
          {audioControls}
          {rateButton}
        </div>
        <Popover.Root>
          <Popover.Trigger asChild>
            <button
              type="button"
              aria-label="Playback options"
              className={cn(control, "@xl/tts:hidden")}
            >
              <SlidersHorizontal aria-hidden className="size-4" />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              side="top"
              align="end"
              aria-label="Playback options"
              className="z-200 mb-2 w-64 max-w-full rounded-2xl border border-border/60 bg-popover/95 p-2 text-popover-foreground shadow-lg backdrop-blur-xl organic-focus-scope"
            >
              <div className="flex items-center justify-between">
                {restart}
                {skip(false)}
                {skip(true)}
                {rateButton}
              </div>
              <div className="flex items-center border-t border-border/60 [&_input]:flex-1">
                {audioControls}
              </div>
              {outputHint && (
                <p className="px-2 pb-2 text-xs text-muted-foreground">{outputHint}</p>
              )}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        <button type="button" className={control} aria-label="Stop playback" onClick={onStop}>
          <X className="size-4" aria-hidden />
        </button>
        {outputHint && (
          <span className="sr-only" role="status">
            {outputHint}
          </span>
        )}
        {isBusy && (
          <span className="sr-only" role="status">
            Loading audio
          </span>
        )}
      </div>
    </div>
  );
}
