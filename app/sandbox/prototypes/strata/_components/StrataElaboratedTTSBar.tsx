"use client";

import type {
  StrataElaboratedTtsSlot,
  StrataElaboratedTtsPayload,
} from "@/lib/strata/elaborated-tts";
import type { NarrationModel, PersistRecording } from "@/lib/strata/narration";

import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Square, Volume2 } from "lucide-react";

import { Button } from "@/components/third-party/ui/button";
import { glass } from "@/components/design-system/primitives";
import { getTTSFromCache, setTTSInCache } from "@/lib/tts/audio-cache";
import {
  estimateStrataElaboratedTtsDurations,
  formatTtsDurationLabel,
  markdownToTtsPlainText,
  narrationParts,
  parseStrataElaboratedTtsFull,
  parseStrataElaboratedTtsSummary,
  sha256HexUtf8,
  STRATA_ELABORATED_SPEECH_SUMMARY_INPUT_MAX_CHARS,
} from "@/lib/strata/elaborated-tts";
import {
  inlineRecording,
  narrationAudio,
  narrationCacheKey,
  narrationScript,
  recordingVoice,
  standardVoice,
  storedRecording,
} from "@/lib/strata/narration";
import { ELEVENLABS_V3_SPEECH_MODEL_ID } from "@/lib/tts/elevenlabs-v3-speech";
import { cn } from "@/lib/utils";

type NarrationProps = {
  pageId: string;
  ownerId: string;
  markdown: string;
  contentJson: Record<string, unknown> | null;
  onPersist: PersistRecording;
  disabled: boolean;
};

type Recording = { audio: Blob | string; script?: string; location: string };
type Source = { hash: string | null; cacheKey: string | null };
const chooser =
  "organic-focus organic-lumen-interactive min-h-11 min-w-0 rounded-lg border border-border/60 bg-background/50 px-inset-sm text-xs";
const names = { summary: "Summary", full: "Reading" };

function Playback({
  recording,
  label,
  onError,
}: {
  recording: Recording;
  label: string;
  onError: () => void;
}) {
  const [src, setSrc] = useState("");

  useEffect(() => {
    const { audio } = recording;

    if (typeof audio === "string") {
      setSrc(audio);

      return;
    }
    const url = URL.createObjectURL(audio);

    setSrc(url);

    return () => URL.revokeObjectURL(url);
  }, [recording]);

  if (!src)
    return (
      <p role="status" className="text-sm">
        Opening recording…
      </p>
    );

  return (
    <div className="min-w-0 space-y-stack-sm">
      <div className="flex min-w-0 items-center gap-inline-sm">
        {/* eslint-disable-next-line jsx-a11y/media-has-caption -- The source and transcript are available as text. */}
        <audio
          className="h-11 min-w-0 flex-1"
          aria-label={label}
          src={src}
          onError={onError}
          controls
          preload="metadata"
        />
        {typeof recording.audio !== "string" && (
          <Button asChild variant="ghost" size="icon" className="size-11 rounded-full">
            <a
              href={src}
              download={"strata-" + label.toLowerCase().replaceAll(" ", "-")}
              aria-label="Download recording"
            >
              <Download aria-hidden />
            </a>
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-start justify-between gap-inline-sm text-xs text-muted-foreground">
        <span>{recording.location}</span>
        {recording.script && (
          <details className="min-w-0 open:w-full">
            <summary className="organic-focus organic-lumen-interactive w-fit cursor-pointer rounded-md">
              Transcript
            </summary>
            <p className="pt-inset-md text-sm leading-relaxed text-foreground">
              {recording.script}
            </p>
          </details>
        )}
      </div>
    </div>
  );
}

function NarrationPart({
  pageId,
  ownerId,
  slot,
  model,
  part,
  plain,
  markdown,
  reading,
  single,
  disabled,
  onPersist,
  saved,
}: Omit<NarrationProps, "contentJson"> & {
  slot: StrataElaboratedTtsSlot;
  model: NarrationModel;
  part: number;
  plain: string;
  reading: string;
  single: boolean;
  saved: StrataElaboratedTtsPayload | null;
}) {
  const [source, setSource] = useState<Source | null>(null);
  const [recording, setRecording] = useState<Recording | null>(null);
  const [error, setError] = useState("");
  const [activity, setActivity] = useState("");
  const [initialSaved] = useState(saved);
  const script = useRef("");
  const running = useRef<AbortController | null>(null);
  const summary = slot === "summary";
  const label = summary ? "Summary" : single ? "Reading" : "Reading part " + (part + 1);
  const [earlier, setEarlier] = useState(false);

  useEffect(() => {
    let active = true;

    async function restore() {
      const hash = await sha256HexUtf8(plain).catch(() => null);

      if (!active) return;
      const cacheKey = hash
        ? await narrationCacheKey(ownerId, pageId, slot, model, hash, part).catch(() => null)
        : null;

      if (!active) return;
      const savedModel = recordingVoice(initialSaved, slot);
      const matches = Boolean(hash && initialSaved?.sourceContentSha256 === hash);

      if (initialSaved && hash && !matches) setEarlier(true);
      if (
        initialSaved &&
        matches &&
        model === savedModel &&
        (single || reading === initialSaved.ttsPlainText)
      ) {
        const audio = storedRecording(initialSaved);

        if (summary && initialSaved.ttsPlainText) script.current = initialSaved.ttsPlainText;

        if (audio) {
          setRecording({
            audio,
            location: "Saved with this page",
            script: initialSaved.ttsPlainText ?? reading,
          });
          setSource({ hash, cacheKey });

          return;
        }
      }
      const cached = cacheKey ? await getTTSFromCache(cacheKey).catch(() => null) : null;

      if (!active) return;
      if (cached instanceof Blob && cached.size)
        setRecording({
          audio: cached,
          location: "Saved on this device",
          script: summary ? undefined : reading,
        });
      setSource({ hash, cacheKey });
    }
    void restore();

    return () => {
      active = false;
      running.current?.abort();
    };
  }, [plain, slot, model, part, single, initialSaved, ownerId, pageId, reading, summary]);

  async function generate() {
    if (!source || running.current || disabled) return;
    const controller = new AbortController();
    const { signal } = controller;

    running.current = controller;
    setError("");
    try {
      if (summary && !script.current) {
        setActivity("Preparing the summary…");
        script.current = await narrationScript(markdown, pageId, model, signal);
      }
      const text = summary ? script.current : reading;

      signal.throwIfAborted();
      setActivity("Making the recording…");
      const audio = await narrationAudio(text, model, signal);

      signal.throwIfAborted();
      setActivity("Saving the recording…");
      let location = "Available in this session";
      // Large recordings and multi-part readings stay in the existing audio
      // cache. Never make a document unsaveable by attaching an audio blob.
      const payload =
        source.hash && single ? await inlineRecording(audio, text, model, source.hash) : null;

      signal.throwIfAborted();
      if (payload && (await onPersist(slot, payload).catch(() => false))) {
        location = "Saved with this page";
        // A page has one slot per reading style. Keep the displaced voice on
        // this device so toggling back does not trigger another paid request.
        const previousVoice = recordingVoice(initialSaved, slot);

        if (
          initialSaved &&
          previousVoice !== model &&
          source.hash &&
          source.hash === initialSaved.sourceContentSha256
        ) {
          const previous = storedRecording(initialSaved);

          if (previous instanceof Blob) {
            await narrationCacheKey(ownerId, pageId, slot, previousVoice, source.hash, part)
              .then((key) => setTTSInCache(key, previous))
              .catch(() => {});
          }
        }
      } else if (source.cacheKey) {
        const cached = await setTTSInCache(source.cacheKey, audio).then(
          () => true,
          () => false
        );

        if (cached) location = "Saved on this device";
      }
      if (!signal.aborted) setRecording({ audio, location, script: text });
    } catch (reason) {
      if (!signal.aborted)
        setError(
          reason instanceof Error ? reason.message : "Couldn’t make a recording. Try again."
        );
    } finally {
      if (running.current === controller) {
        running.current = null;
        if (!signal.aborted) setActivity("");
      }
    }
  }

  if (recording)
    return (
      <Playback
        label={label}
        recording={recording}
        onError={() => {
          setRecording(null);
          setError("This recording couldn’t play. You can make another one.");
        }}
      />
    );
  if (!source)
    return (
      <p role="status" className="text-xs text-muted-foreground">
        Checking saved audio…
      </p>
    );

  const duration = estimateStrataElaboratedTtsDurations(reading).estimatedPlaybackSeconds;
  const description = summary
    ? plain.length > STRATA_ELABORATED_SPEECH_SUMMARY_INPUT_MAX_CHARS
      ? "About 25 seconds · first " +
        STRATA_ELABORATED_SPEECH_SUMMARY_INPUT_MAX_CHARS.toLocaleString() +
        " characters"
      : "A spoken overview · about 25 seconds"
    : "About " + formatTtsDurationLabel(duration ?? 0) + (single ? "" : " · just this part");

  return (
    <div className="space-y-stack-sm">
      <div className="flex flex-wrap items-center justify-between gap-inline-sm">
        <p role="status" className="text-xs text-muted-foreground">
          {activity || description}
        </p>
        {activity ? (
          <Button
            className="min-h-11 rounded-full"
            variant="outline"
            onClick={() => {
              running.current?.abort();
              running.current = null;
              setActivity("");
            }}
          >
            <Square aria-hidden />
            Stop audio
          </Button>
        ) : (
          <Button
            className="min-h-11 rounded-full"
            disabled={disabled}
            onClick={() => void generate()}
          >
            <Volume2 aria-hidden />
            {summary ? "Make summary" : single ? "Make reading" : "Make this part"}
          </Button>
        )}
      </div>
      {earlier && (
        <p className="text-xs text-muted-foreground">
          The saved recording is from an earlier synthesis.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

export function StrataNarration(props: NarrationProps) {
  const { markdown, contentJson } = props;
  const plain = useMemo(() => markdownToTtsPlainText(markdown), [markdown]);
  const parts = useMemo(() => narrationParts(plain), [plain]);
  const summary = useMemo(() => parseStrataElaboratedTtsSummary(contentJson), [contentJson]);
  const full = useMemo(() => parseStrataElaboratedTtsFull(contentJson), [contentJson]);
  const [slot, setSlot] = useState<StrataElaboratedTtsSlot>(!summary && full ? "full" : "summary");
  const [part, setPart] = useState(0);
  const saved = slot === "summary" ? summary : full;
  const [voices, setVoices] = useState<Partial<Record<StrataElaboratedTtsSlot, NarrationModel>>>(
    {}
  );
  const model = voices[slot] ?? recordingVoice(saved, slot);

  if (!parts.length)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        There’s no readable text in this synthesis.
      </p>
    );
  const multiple = slot === "full" && parts.length > 1;
  const index = multiple ? Math.min(part, parts.length - 1) : 0;

  return (
    <section
      aria-label="Narration"
      className={cn(glass(), "min-w-0 space-y-stack-md rounded-2xl p-inset-md sm:p-inset-lg")}
    >
      <div className="flex flex-wrap items-center justify-between gap-inline-sm">
        <div className="flex gap-inline-xs" role="group" aria-label="Recording type">
          {(["summary", "full"] as const).map((value) => (
            <Button
              key={value}
              className="min-h-11 rounded-full"
              variant={slot === value ? "secondary" : "ghost"}
              size="sm"
              aria-pressed={slot === value}
              onClick={() => setSlot(value)}
            >
              {names[value]}
            </Button>
          ))}
        </div>
        <div className="flex min-w-0 flex-wrap gap-inline-sm">
          {multiple && (
            <select
              className={chooser}
              aria-label="Reading part"
              value={index}
              onChange={(e) => setPart(Number(e.target.value))}
            >
              {parts.map((_, i) => (
                <option key={i} value={i}>
                  Part {i + 1} of {parts.length}
                </option>
              ))}
            </select>
          )}
          <select
            className={chooser}
            aria-label="Narration voice"
            value={model}
            onChange={(e) => setVoices({ ...voices, [slot]: e.target.value as NarrationModel })}
          >
            <option value={standardVoice}>Standard voice</option>
            <option value={ELEVENLABS_V3_SPEECH_MODEL_ID}>Expressive voice</option>
          </select>
        </div>
      </div>
      <NarrationPart
        key={[slot, index, model].join(":")}
        {...props}
        plain={plain}
        model={model}
        part={index}
        slot={slot}
        saved={saved}
        single={!multiple}
        reading={slot === "summary" ? "" : (parts[index] ?? "")}
      />
    </section>
  );
}
