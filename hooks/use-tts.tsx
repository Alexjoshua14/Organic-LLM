import { useRef, useState, useCallback, useEffect, useMemo } from "react";

import { AlignmentData, AudioStreamChunkSchema } from "@/lib/schemas/tts";
import { createLogger } from "@/lib/logger";
import {
  mergeAlignments,
  processAudioChunk,
  processAudioStream,
  waitForSourceBuffer,
  decodeAudioBase64,
} from "@/lib/llm/tts/helpers";
import { getTTSCacheKey, getTTSFromCache, setTTSInCache } from "@/lib/tts/audio-cache";

// Create a logger instance for this hook file
const logger = createLogger("hooks/use-tts.tsx");

/** Play was aborted (e.g. user closed, or source cleared). Don't log as error. */
function isPlayAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === "AbortError") return true;

  return (err as { name?: string })?.name === "AbortError";
}

/**
 * Check if MediaSource API is supported in this browser
 * MediaSource is not well-supported on iOS Safari and some mobile browsers
 */
function isMediaSourceSupported(): boolean {
  return typeof MediaSource !== "undefined" && MediaSource.isTypeSupported("audio/mpeg");
}

/** The browser refused to start audio without a fresh user gesture (iOS Safari, autoplay). */
function isPlayBlockedError(err: unknown): boolean {
  return (err as { name?: string })?.name === "NotAllowedError";
}

/**
 * Why a read-aloud could not be heard. `http` and `network` end in status `error`;
 * `playback-blocked` leaves the audio loaded and paused, so a tap on Play can start it.
 */
export type TTSError =
  | { kind: "http"; httpStatus: number }
  | { kind: "network" }
  | { kind: "playback-blocked" };

/** Lifecycle + playback status for TTS streaming. */
export type TTSStatus =
  | "ready"
  | "processing"
  | "readyToPlay"
  | "playing"
  | "paused"
  | "error"
  | "complete";

/**
 * Custom React hook to handle Text-to-Speech (TTS) streaming audio, playback control,
 * alignment processing, and state management.
 */
export function useTTS({
  onStatusChange,
  onTimeUpdate,
  onDurationChange,
  onAlignment,
  onEnded,
  onError,
  audioRef,
  autoplay = true,
  /** When false, never sets `audio.controls` (app-level / hidden `<audio>`). Default true. */
  showNativeControls = true,
}: {
  onStatusChange?: (status: TTSStatus) => void;
  onTimeUpdate?: (time: number) => void;
  onDurationChange?: (duration: number) => void;
  /** Playback reached the end of the clip. (`onStatusChange` reports this as "ready".) */
  onEnded?: () => void;
  onError?: (error: TTSError) => void;
  onAlignment?: (alignment: {
    alignment?: AlignmentData;
    normalizedAlignment?: AlignmentData;
  }) => void;
  audioRef?: React.RefObject<HTMLAudioElement | null>;
  autoplay?: boolean;
  showNativeControls?: boolean;
} = {}) {
  // Ref for maintaining the MediaSource instance
  const mediaSourceRef = useRef<MediaSource | null>(null);
  // Ref for a possible time update interval (not used directly)
  const timeUpdateIntervalRef = useRef<number | null>(null);
  // The in-flight read-aloud. Aborted on close, on a new stream and on unmount, so a request
  // that resolves late can never attach audio or call play() after the user stopped it.
  const pendingStream = useRef<AbortController | null>(null);

  useEffect(() => () => pendingStream.current?.abort(), []);
  // Ref to remove previous audio listeners when setting up again (avoids duplicates)
  const audioListenersRef = useRef<{
    el: HTMLAudioElement;
    handlers: Array<{ type: string; fn: EventListener }>;
  } | null>(null);

  const removeAttachedAudioListeners = useCallback(() => {
    const audio = audioRef?.current;
    const attached = audioListenersRef.current;

    if (!audio || !attached || attached.el !== audio) return;

    for (const { type, fn } of attached.handlers) {
      audio.removeEventListener(type, fn);
    }
    audioListenersRef.current = null;
  }, [audioRef]);

  // Status of TTS playback/processing lifecycle
  const [status, setStatus] = useState<TTSStatus>("ready");
  // Total audio duration (in seconds)
  const [duration, setDuration] = useState<number | null>(null);
  // Current playback time (in seconds)
  const [currentTime, setCurrentTime] = useState<number | null>(null);
  // Array accumulating all alignment chunks as they are streamed
  const [allAlignments, setAllAlignments] = useState<
    Array<{ alignment?: AlignmentData; normalizedAlignment?: AlignmentData }>
  >([]);

  // Memoized merged alignment, built from all received alignment chunks
  const mergedAlignment = useMemo(() => {
    if (allAlignments.length === 0) return null;

    return mergeAlignments(allAlignments);
  }, [allAlignments]);

  // Set of current character indices being spoken at the current time
  const currentCharacterIndices = useMemo(() => {
    if (!mergedAlignment || currentTime === null) return new Set<number>();

    // Prefer normalized alignment for better accuracy if available
    const alignment = mergedAlignment.normalizedAlignment || mergedAlignment.alignment;

    if (!alignment) return new Set<number>();

    const indices = new Set<number>();

    // Check all alignment intervals to find which indices are currently active
    for (let i = 0; i < alignment.characterStartTimesSeconds.length; i++) {
      const startTime = alignment.characterStartTimesSeconds[i];
      const endTime = alignment.characterEndTimesSeconds[i];

      if (currentTime >= startTime && currentTime <= endTime) {
        indices.add(i);
      }
    }

    return indices;
  }, [mergedAlignment, currentTime]);

  // Minimal valid MP3 frame (silence, ~0.03s)
  const SILENT_MP3 =
    "data:audio/mpeg;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4Ljc2LjEwMAAAAAAAAAAAAAAA//tQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWGluZwAAAA8AAAACAAABhgC7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7//////////////////////////////////////////////////////////////////8AAAAATGF2YzU4LjEzAAAAAAAAAAAAAAAAJAAAAAAAAAAAAYYoRBqpAAAAAAD/+1DEAAAHAALJ9AAAJMIYaz80IAQAABY+gn/BwfB8HwfB8EAQBA5/ygIAgCAIfg+D4Pg+D58EAQBA5/KAgCAIHwfB8HwfB8+CAIAgc/lAQBAED4Pg+D4Pg+fBAEAQOfygIAgCB8HwfB8HwfPggCAIHP+sEAQBA+D4Pg+D5/0AQBA5/KAgCAIHwfB8HwfB8+CAIAgc/5QEAQBA+D4Pg+D4Pn/+1DEMwPAAADSAAAAIAAAGkAAAAQBAEAQOfygIAgCB8HwfB8HwfPggCAIHP5QEAQBAEHwfB8HwfB8+CAIAgc/lAQBAED4Pg+D4Pg+fBAEAQOfygIAgCB8HwfB8HwfPggCAIHP5QEAQBA+D4Pg+D4Pn/QBAEAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

  /**
   * "Primes" the audio element to allow programmatic playback on platforms
   * with strict autoplay/user-gesture policies (notably iOS Safari).
   * Plays a short silent MP3 frame to "unlock" playback.
   */
  const prime = useCallback(() => {
    const audio = audioRef?.current;

    if (!audio) return;
    audio.src = SILENT_MP3;
    audio.play().catch(() => {});
  }, [audioRef]);

  /**
   * Callback triggered when enough audio is buffered for playback.
   * Handles updating state and starting playback (autoplay), and ensures proper UI controls.
   */
  const onReadyToPlay = useCallback(async () => {
    try {
      setStatus("readyToPlay");
      onStatusChange?.("readyToPlay");
      if (audioRef?.current) {
        if (showNativeControls) {
          audioRef.current.controls = true;
        }
        if (autoplay) {
          await audioRef.current.play();
        }
      }
      logger.log(
        "streamAudio",
        `Ready to play audio, current duration of ready audio is: ${audioRef?.current?.duration}`
      );
    } catch (err) {
      if (!isPlayAbortError(err)) {
        logger.error("streamAudio", `Error playing audio early: ${err}`);
      }
    }
  }, [audioRef, autoplay, onStatusChange, showNativeControls]);

  const close = useCallback(async () => {
    // Cleanup: abort stream, clear MediaSource, remove audio URL, reset state.
    pendingStream.current?.abort();
    pendingStream.current = null;
    // Detach first: `src=""` + `load()` can fire `error` asynchronously; a ref gate
    // cleared on microtasks loses to that on WebKit.
    removeAttachedAudioListeners();

    // Pause audio if playing
    if (audioRef?.current) {
      try {
        audioRef.current.pause();
      } catch (err) {
        // Ignore pause errors
        logger.error("streamAudio", `Error pausing audio: ${err}`);
      }

      // Remove event listeners if any (in case you attached some outside React effect)
      // Optionally: audioRef.current.src = ''
      // Revoke object URL if present
      const src = audioRef.current.src;

      if (src && src.startsWith("blob:")) {
        URL.revokeObjectURL(src);
      }
      audioRef.current.src = "";
      audioRef.current.load();
    }

    // Close MediaSource if present
    if (mediaSourceRef.current && mediaSourceRef.current.readyState === "open") {
      try {
        mediaSourceRef.current.endOfStream();
      } catch {
        // ignore
      }
    }
    mediaSourceRef.current = null;

    // Reset states
    setAllAlignments([]);
    setStatus("ready");
    setDuration(0);
    setCurrentTime(0);

    // Optionally: abort fetch controller or streaming, if implemented elsewhere
  }, [audioRef, removeAttachedAudioListeners]);

  /**
   * Set up audio element event listeners (shared between MediaSource and blob approaches).
   * Removes any previous listeners we added to the same element to avoid duplicates when
   * streamAudio is called multiple times.
   */
  const setupAudioEventListeners = useCallback(
    (audio: HTMLAudioElement) => {
      if (audioListenersRef.current?.el === audio) {
        for (const { type, fn } of audioListenersRef.current.handlers) {
          audio.removeEventListener(type, fn);
        }
        audioListenersRef.current = null;
      }

      const handlers: Array<{ type: string; fn: EventListener }> = [];

      const add = (type: string, fn: EventListener) => {
        audio.addEventListener(type, fn);
        handlers.push({ type, fn });
      };

      add("durationchange", () => {
        onDurationChange?.(audio.duration || 0);
        setDuration(audio.duration || 0);
        logger.log("streamAudio", `Duration changed: ${audio.duration}`);
      });
      add("timeupdate", () => {
        setCurrentTime(audio.currentTime);
        onTimeUpdate?.(audio.currentTime);
      });
      add("play", () => {
        setStatus("playing");
        onStatusChange?.("playing");
      });
      add("pause", () => {
        setStatus("paused");
        onStatusChange?.("paused");
      });
      add("ended", () => {
        setStatus("complete");
        onStatusChange?.("ready");
        onEnded?.();
        if (timeUpdateIntervalRef.current) {
          clearInterval(timeUpdateIntervalRef.current);
        }
      });
      add("error", (e) => {
        setStatus("error");
        onStatusChange?.("error");
        logger.error("streamAudio", `Audio error: ${e}`);
      });

      audioListenersRef.current = { el: audio, handlers };
    },
    [onDurationChange, onTimeUpdate, onStatusChange, onEnded]
  );

  /**
   * Process alignment data from a chunk (shared between both approaches)
   */
  const processChunkAlignment = useCallback(
    (chunk: { alignment?: AlignmentData; normalizedAlignment?: AlignmentData }) => {
      if (chunk.alignment || chunk.normalizedAlignment) {
        const alignmentData = {
          alignment: chunk.alignment,
          normalizedAlignment: chunk.normalizedAlignment,
        };

        onAlignment?.(alignmentData);
        setAllAlignments((prev) => [...prev, alignmentData]);
      }
    },
    [onAlignment]
  );

  /**
   * Unified stream audio function that handles both MediaSource and blob-based approaches.
   * Uses IndexedDB cache so the same message is not regenerated (secure, same-origin only).
   */
  const streamAudio = useCallback(
    async ({ text, processText = true }: { text: string; processText?: boolean }) => {
      // Reset alignments for new stream
      setAllAlignments([]);

      if (!audioRef?.current) {
        logger.error("streamAudio", "No audio ref");

        return;
      }

      // A new read-aloud supersedes any earlier one that is still loading.
      pendingStream.current?.abort();
      const request = new AbortController();

      pendingStream.current = request;
      const { signal } = request;
      const isCurrentStream = () => !signal.aborted;
      const failStream = (error: TTSError, reason?: unknown) => {
        if (!isCurrentStream()) return;
        logger.error("streamAudio", `Read-aloud stream failed: ${reason ?? error.kind}`);
        setStatus("error");
        onStatusChange?.("error");
        onError?.(error);
      };
      // Autoplay that the browser refuses is not a failure: the audio is loaded and a tap plays it.
      const reportPlayError = (err: unknown, where: string) => {
        if (isPlayAbortError(err) || !isCurrentStream()) return;
        if (isPlayBlockedError(err)) {
          onError?.({ kind: "playback-blocked" });

          return;
        }
        logger.error("streamAudio", `Error playing ${where}: ${err}`);
      };

      const audio = audioRef.current;
      const useMediaSource = isMediaSourceSupported();

      // Show loading state immediately so the user knows the click was registered
      setStatus("processing");
      onStatusChange?.("processing");

      // Cleanup old object URLs if any to prevent memory leaks
      const oldSrc = audio.src;

      if (oldSrc && oldSrc.startsWith("blob:")) {
        URL.revokeObjectURL(oldSrc);
      }

      // Set up event listeners (shared)
      setupAudioEventListeners(audio);

      const cacheKeyInput = {
        text,
        model: "eleven_multilingual_v2",
        skipTransform: !processText,
      };
      const cacheKey = await getTTSCacheKey(cacheKeyInput);

      if (!isCurrentStream()) return;
      const cached = await getTTSFromCache(cacheKey).catch(() => null);

      if (!isCurrentStream()) return;

      if (cached && cached.size > 0) {
        logger.log("streamAudio", "Playing from local cache");
        const blobUrl = URL.createObjectURL(cached);

        audio.src = blobUrl;
        audio.load();
        setStatus("readyToPlay");
        onStatusChange?.("readyToPlay");
        if (audioRef?.current) {
          if (showNativeControls) {
            audioRef.current.controls = true;
          }
          if (autoplay) {
            audioRef.current.play().catch((err) => reportPlayError(err, "cached audio"));
          }
        }

        return;
      }

      // Make TTS request to backend API (shared)
      let res: Response;

      try {
        res = await fetch("/api/ai/tts-v2", {
          signal,
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            text,
            model: "eleven_multilingual_v2",
            skipTransform: !processText,
          }),
        });
      } catch (err) {
        // Stop / a newer stream aborted the request: that is not a failure.
        if (isPlayAbortError(err)) return;
        failStream({ kind: "network" }, err);

        return;
      }

      if (!isCurrentStream()) return;

      if (!res.ok || !res.body) {
        failStream({ kind: "http", httpStatus: res.status }, `HTTP ${res.status}`);

        return;
      }

      setStatus("processing");
      onStatusChange?.("processing");

      if (useMediaSource) {
        // MediaSource path: stream chunks directly to SourceBuffer
        const mediaSource = new MediaSource();

        mediaSourceRef.current = mediaSource;
        const blobUrl = URL.createObjectURL(mediaSource);

        audio.src = blobUrl;

        const mediaSourceAudioChunks: Uint8Array[] = [];
        // Set once playback has been started for this stream. After that the element belongs
        // to the listener: a paused clip stays paused, a playing one keeps its "playing" status.
        let startedPlayback = false;

        const handleOpen = async () => {
          if (!isCurrentStream()) return;

          const sourceBuffer = mediaSource.addSourceBuffer("audio/mpeg");
          const reader = res.body!.getReader();

          signal.addEventListener("abort", () => void reader.cancel().catch(() => {}), {
            once: true,
          });

          const callbacks = {
            onAlignment,
            setAllAlignments,
            onReadyToPlay: async () => {
              if (!isCurrentStream()) return;
              startedPlayback = true;
              await onReadyToPlay();
            },
            onAudioChunk: (bytes: Uint8Array) => mediaSourceAudioChunks.push(bytes),
          };

          const remainingBuffer = await processAudioStream(reader, sourceBuffer, callbacks);

          if (!isCurrentStream()) return;

          const trimmed = remainingBuffer.trim();

          if (trimmed && trimmed.startsWith("{")) {
            try {
              const chunk = AudioStreamChunkSchema.parse(JSON.parse(trimmed));

              await processAudioChunk(chunk, sourceBuffer, callbacks);
            } catch (err) {
              logger.error("streamAudio", `Error parsing final chunk: ${err}`);
            }
          }

          if (!isCurrentStream()) return;
          await waitForSourceBuffer(sourceBuffer);
          if (!isCurrentStream()) return;
          mediaSource.endOfStream();

          // Cache the full audio for next time (same message => no refetch)
          if (mediaSourceAudioChunks.length > 0) {
            const totalLength = mediaSourceAudioChunks.reduce((s, c) => s + c.length, 0);
            const combined = new Uint8Array(totalLength);
            let offset = 0;

            for (const c of mediaSourceAudioChunks) {
              combined.set(c, offset);
              offset += c.length;
            }
            const blob = new Blob([combined], { type: "audio/mpeg" });

            setTTSInCache(cacheKey, blob).catch((err) =>
              logger.error("streamAudio", `Failed to cache audio: ${err}`)
            );
          }

          // Playback already began while the rest downloaded: the download finishing changes
          // nothing the listener can see. Re-announcing readyToPlay here used to drop a playing
          // read-aloud back to "ready" (no Stop button), and play() would undo a user's pause.
          if (startedPlayback) return;

          // Short clips (< MIN_BUFFERED_SECONDS) never reach onReadyToPlay, so the UI could stay
          // on "processing"; announce ready and start playback here instead.
          setStatus("readyToPlay");
          onStatusChange?.("readyToPlay");
          if (audioRef?.current) {
            if (showNativeControls) {
              audioRef.current.controls = true;
            }
            if (autoplay) {
              audioRef.current.play().catch((err) => reportPlayError(err, "after stream complete"));
            }
          }
        };

        mediaSource.addEventListener(
          "sourceopen",
          () => {
            void handleOpen().catch((err) => failStream({ kind: "network" }, err));
          },
          { once: true, signal }
        );
      } else {
        // Blob path: collect all chunks, then create blob
        logger.log("streamAudio", "Using blob fallback (MediaSource not supported)");

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        const audioChunks: Uint8Array[] = [];

        while (true) {
          if (!isCurrentStream()) {
            void reader.cancel().catch(() => {});

            return;
          }
          let read: ReadableStreamReadResult<Uint8Array>;

          try {
            read = await reader.read();
          } catch (err) {
            failStream({ kind: "network" }, err);

            return;
          }
          const { value, done } = read;

          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");

          buffer = lines.pop() || "";

          for (const line of lines) {
            if (!line.trim()) continue;

            try {
              const chunk = AudioStreamChunkSchema.parse(JSON.parse(line));

              processChunkAlignment(chunk);

              if (chunk.audioBase64) {
                const audioBytes = decodeAudioBase64(chunk.audioBase64);

                audioChunks.push(audioBytes);
              }
            } catch (err) {
              logger.error("streamAudio", `Error parsing chunk: ${err}`);
            }
          }
        }

        if (!isCurrentStream()) return;

        // Process remaining buffer (only if it looks like a complete JSON object)
        const trimmedBuffer = buffer.trim();

        if (trimmedBuffer && trimmedBuffer.startsWith("{")) {
          try {
            const chunk = AudioStreamChunkSchema.parse(JSON.parse(trimmedBuffer));

            processChunkAlignment(chunk);
            if (chunk.audioBase64) {
              const audioBytes = decodeAudioBase64(chunk.audioBase64);

              audioChunks.push(audioBytes);
            }
          } catch (err) {
            logger.error("streamAudio", `Error parsing final chunk: ${err}`);
          }
        }

        // Combine chunks into blob
        const totalLength = audioChunks.reduce((sum, chunk) => sum + chunk.length, 0);
        const combinedAudio = new Uint8Array(totalLength);
        let offset = 0;

        for (const chunk of audioChunks) {
          combinedAudio.set(chunk, offset);
          offset += chunk.length;
        }

        const blob = new Blob([combinedAudio], { type: "audio/mpeg" });

        setTTSInCache(cacheKey, blob).catch((err) =>
          logger.error("streamAudio", `Failed to cache audio: ${err}`)
        );
        const blobUrl = URL.createObjectURL(blob);

        audio.src = blobUrl;

        // Wait for metadata to load
        const loaded = await new Promise<boolean>((resolve) => {
          const settle = (ok: boolean) => {
            audio.removeEventListener("loadedmetadata", onLoadedMetadata);
            audio.removeEventListener("error", onLoadError);
            signal.removeEventListener("abort", onAbort);
            resolve(ok);
          };
          const onLoadedMetadata = () => settle(true);
          // The element's own `error` listener already reports status "error".
          const onLoadError = () => settle(false);
          const onAbort = () => settle(false);

          audio.addEventListener("loadedmetadata", onLoadedMetadata);
          audio.addEventListener("error", onLoadError);
          signal.addEventListener("abort", onAbort);
          audio.load();
        });

        if (!loaded || !isCurrentStream()) return;

        setStatus("readyToPlay");
        onStatusChange?.("readyToPlay");
        onDurationChange?.(audio.duration || 0);
        setDuration(audio.duration || 0);

        if (audioRef?.current && showNativeControls) {
          audioRef.current.controls = true;
        }

        if (autoplay) {
          await audio.play().catch((err) => reportPlayError(err, "audio"));
        }
      }
    },
    [
      audioRef,
      autoplay,
      showNativeControls,
      onAlignment,
      onError,
      onStatusChange,
      onDurationChange,
      onTimeUpdate,
      onReadyToPlay,
      setupAudioEventListeners,
      processChunkAlignment,
    ]
  );

  // ---- Media Playback Controls ----

  /**
   * Play the audio if ready (wrapper for audio element play, with logging)
   */
  const play = useCallback(() => {
    logger.log("play", "Attempting to play audio");
    if (audioRef?.current) {
      audioRef.current.play().catch((err) => {
        if (!isPlayAbortError(err)) {
          logger.error("play", `Error playing: ${err}`);
        }
      });
    }
  }, [audioRef]);

  /**
   * Pause the audio (wrapper for audio element pause, with logging)
   */
  const pause = useCallback(() => {
    logger.log("pause", "Attempting to pause audio");
    if (audioRef?.current) {
      audioRef.current.pause();
    }
  }, [audioRef]);

  /**
   * Stop playback: pause, reset to start, set status to "ready"
   */
  const stop = useCallback(() => {
    logger.log("stop", "Attempting to stop audio");
    if (audioRef?.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      onStatusChange?.("ready");
    }
  }, [onStatusChange]);

  /**
   * Seek to a certain time (in seconds) in the audio, clamped to valid bounds
   */
  const seek = useCallback(
    (time: number) => {
      if (audioRef?.current) {
        audioRef.current.currentTime = Math.max(0, Math.min(time, audioRef.current.duration || 0));
      }
    },
    [audioRef]
  );

  // ---- API: Return all controls and state for use in TTS components ----
  return {
    // Expose TTS controls, audio state, and alignment data for use in consuming components
    prime, // Prime the audio element for programmatic playback
    streamAudio, // Function to start TTS streaming for a new text
    status, // Current playback/processing status
    play, // Play audio
    pause, // Pause audio
    stop, // Stop (pause + reset to beginning)
    seek, // Seek to specific time
    close, // Close and clean up audio/MediaSource
    duration, // Total audio duration (seconds)
    currentTime, // Current playback time (seconds)
    allAlignments, // All accumulated alignment data
    mergedAlignment, // Alignment merged from all chunks
    currentCharacterIndices, // Current character indices being spoken (for highlighting)
  };
}
