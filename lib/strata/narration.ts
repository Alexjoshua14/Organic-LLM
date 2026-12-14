import type {
  StrataElaboratedTtsSlot,
  StrataElaboratedTtsPayload,
} from "@/lib/strata/elaborated-tts";

import { fromBase64, toBase64 } from "@/lib/crypto/web-crypto-bytes";
import { clampTtsPlainText } from "@/lib/strata/elaborated-tts";
import { getTTSCacheKey } from "@/lib/tts/audio-cache";
import { ELEVENLABS_V3_SPEECH_MODEL_ID } from "@/lib/tts/elevenlabs-v3-speech";

export const standardVoice = "gpt-4o-mini-tts";
export type NarrationModel = typeof standardVoice | typeof ELEVENLABS_V3_SPEECH_MODEL_ID;
export type PersistRecording = (
  slot: StrataElaboratedTtsSlot,
  payload: StrataElaboratedTtsPayload
) => Promise<boolean>;

// Leave room under the action limit for both document text and Base64 expansion.
const INLINE_AUDIO_BYTES = 256 * 1024;

/** Older summaries used Eleven v3 before a voice was stored with the page. */
export function recordingVoice(
  saved: StrataElaboratedTtsPayload | null | undefined,
  slot: StrataElaboratedTtsSlot
): NarrationModel {
  return saved?.ttsModel === ELEVENLABS_V3_SPEECH_MODEL_ID ||
    (saved && !saved.ttsModel && slot === "summary")
    ? ELEVENLABS_V3_SPEECH_MODEL_ID
    : standardVoice;
}

export function narrationCacheKey(
  ownerId: string,
  pageId: string,
  slot: StrataElaboratedTtsSlot,
  model: NarrationModel,
  source: string,
  part: number
) {
  return getTTSCacheKey({
    model,
    text: JSON.stringify(["strata", ownerId, pageId, slot, source, part]),
    skipTransform: true,
  });
}

function mimeType(value: unknown) {
  return typeof value === "string" && /^audio\/[\w.+-]+$/i.test(value) ? value : "audio/mpeg";
}

export function storedRecording(saved: StrataElaboratedTtsPayload): Blob | string | null {
  try {
    if (saved.audioBase64) {
      const bytes = fromBase64(saved.audioBase64);

      return bytes.length ? new Blob([bytes.slice()], { type: mimeType(saved.mediaType) }) : null;
    }
    if (saved.remoteUrl && new URL(saved.remoteUrl).protocol === "https:") return saved.remoteUrl;
  } catch {
    // A damaged legacy recording must not block replacing it.
  }

  return null;
}

export async function inlineRecording(
  blob: Blob,
  script: string,
  model: NarrationModel,
  sourceHash: string
): Promise<StrataElaboratedTtsPayload | null> {
  if (!blob.size || blob.size > INLINE_AUDIO_BYTES) return null;

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    audioBase64: toBase64(new Uint8Array(await blob.arrayBuffer())),
    mediaType: mimeType(blob.type),
    sourceContentSha256: sourceHash,
    ttsModel: model,
    ttsPlainText: script,
  };
}

async function checkedFetch(
  path: string,
  body: Record<string, string>,
  signal: AbortSignal,
  audio = false
) {
  const response = await fetch(path, {
    method: "POST",
    body: JSON.stringify(audio ? { ...body, skipTransform: true } : body),
    signal,
    headers: {
      "Content-Type": "application/json",
      Accept: audio ? "audio/mpeg" : "application/json",
    },
  }).catch(() => null);

  signal.throwIfAborted();
  if (!response) throw new Error("Check your connection and try again.");
  if (response.ok) return response;
  const payload = await response.json().catch(() => null);

  if (response.status === 401) throw new Error("Sign in again to make a recording.");
  if (payload?.code === "plan_limit") throw new Error("Your plan limit has been reached.");
  if (response.status === 429) throw new Error("Too many recordings. Wait a moment and try again.");
  if (audio && response.status === 503 && body.model === ELEVENLABS_V3_SPEECH_MODEL_ID)
    throw new Error("Expressive speech is unavailable. Try the standard voice.");
  throw new Error(
    audio ? "Couldn’t make a recording. Try again." : "Couldn’t prepare the summary. Try again."
  );
}

export async function narrationScript(
  markdown: string,
  pageId: string,
  model: NarrationModel,
  signal: AbortSignal
) {
  const response = await checkedFetch(
    "/api/prototypes/strata/elaborated-speech-summary",
    { elaboratedMarkdown: markdown, pageId, ttsModel: model },
    signal
  );
  const result = await response.json().catch(() => null);

  if (typeof result?.script !== "string" || !result.script.trim())
    throw new Error("The summary was empty. Try again.");

  return clampTtsPlainText(result.script.trim()).text;
}

export async function narrationAudio(script: string, model: NarrationModel, signal: AbortSignal) {
  const response = await checkedFetch("/api/ai/tts", { text: script, model }, signal, true);
  const error = new Error("Couldn’t read the recording. Try again.");

  if (response.headers.get("content-type")?.startsWith("audio/")) {
    const blob = await response.blob();

    if (!blob.size) throw error;

    return blob;
  }

  // A client may straddle a deploy that still returns the SDK's JSON audio.
  const data = (await response.json().catch(() => null))?.data;
  const type = mimeType(data?.mediaType);

  try {
    const base64 = data?.base64 ?? data?.base64Data;
    const raw = data?.uint8Array ?? data?.uint8ArrayData;

    if (typeof base64 === "string" && base64) {
      const bytes = fromBase64(base64);

      if (bytes.length) return new Blob([bytes.slice()], { type });
    }
    if (raw && typeof raw === "object") {
      const values = Object.values(raw);

      if (
        values.length &&
        values.every(
          (value) =>
            typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 255
        )
      ) {
        return new Blob([new Uint8Array(values as number[])], { type });
      }
    }
  } catch {
    throw error;
  }
  throw error;
}
