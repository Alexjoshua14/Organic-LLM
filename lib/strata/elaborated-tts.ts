import z from "zod";

/**
 * Legacy key on `elaborated.contentJson` for app-managed narration (verbatim slot).
 * Prefixed to avoid collisions with model-produced `elaboratedArtifacts`.
 */
export const STRATA_ELABORATED_TTS_JSON_KEY = "_strataElaboratedTts";

export const STRATA_ELABORATED_TTS_SUMMARY_KEY = "_strataElaboratedTtsSummary";
export const STRATA_ELABORATED_TTS_FULL_KEY = "_strataElaboratedTtsFull";

export type StrataElaboratedTtsSlot = "summary" | "full";

const STRATA_ELABORATED_TTS_SLOT_KEYS: Record<StrataElaboratedTtsSlot, string> = {
  summary: STRATA_ELABORATED_TTS_SUMMARY_KEY,
  full: STRATA_ELABORATED_TTS_FULL_KEY,
};

/** Inline audio for JSONB / local storage; swap for `remoteUrl` when uploading to object storage. */
export const StrataElaboratedTtsPayloadSchema = z
  .object({
    version: z.literal(1),
    mediaType: z.string().min(1),
    audioBase64: z.string().min(1).optional(),
    /** When set, clients should stream from this URL instead of decoding `audioBase64`. */
    remoteUrl: z.string().url().optional(),
    generatedAt: z.string().min(1),
    /** SHA-256 (hex) of full elaborated plain text at generation time (markdown stripped). */
    sourceContentSha256: z.string().length(64),
    ttsInputWasTruncated: z.boolean().optional(),
    /** Exact plain text sent to TTS (summary script or clamped verbatim). Omitted on older payloads. */
    ttsPlainText: z.string().min(1).optional(),
    ttsModel: z.string().min(1).optional(),
  })
  .refine((v) => Boolean(v.audioBase64 || v.remoteUrl), {
    message: "Strata elaborated TTS requires audioBase64 or remoteUrl",
  });

export type StrataElaboratedTtsPayload = z.infer<typeof StrataElaboratedTtsPayloadSchema>;

export const STRATA_ELABORATED_TTS_MAX_CHARS = 4000;
export const INLINE_SECTION_BYTES = 512 * 1024;

/** Keep individual requests bounded without silently dropping the rest of a long synthesis. */
export function narrationParts(plain: string): string[] {
  const parts: string[] = [];
  const limit = STRATA_ELABORATED_TTS_MAX_CHARS;
  let rest = plain.trim();

  while (rest.length > limit) {
    const prefix = rest.slice(0, limit);
    const sentence =
      Math.max(prefix.lastIndexOf(". "), prefix.lastIndexOf("? "), prefix.lastIndexOf("! ")) + 1;
    const word = prefix.lastIndexOf(" ");
    let boundary = sentence >= limit / 2 ? sentence : word >= limit / 2 ? word : limit;

    // Avoid splitting a surrogate pair, including long sources without spaces.
    if (/[\uD800-\uDBFF]/.test(prefix[boundary - 1]!)) boundary--;
    parts.push(rest.slice(0, boundary).trimEnd());
    rest = rest.slice(boundary).trimStart();
  }
  if (rest) parts.push(rest);

  return parts;
}

/** Max characters of elaborated plain text sent to the speech-summary model. */
export const STRATA_ELABORATED_SPEECH_SUMMARY_INPUT_MAX_CHARS = 12_000;

export function markdownToTtsPlainText(markdown: string): string {
  let s = markdown;

  s = s.replace(/```[\s\S]*?```/g, " ");
  s = s.replace(/`[^`]*`/g, " ");
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  s = s.replace(/^#{1,6}\s+/gm, "");
  s = s.replace(/^\s*[-*+]\s+/gm, "");
  s = s.replace(/^\s*\d+\.\s+/gm, "");
  s = s.replace(/^>\s?/gm, "");
  s = s.replace(/\*\*([^*]+)\*\*/g, "$1");
  s = s.replace(/\*([^*]+)\*/g, "$1");
  s = s.replace(/__([^_]+)__/g, "$1");
  s = s.replace(/_([^_]+)_/g, "$1");
  s = s.replace(/~~([^~]+)~~/g, "$1");
  s = s.replace(/\|/g, " ");
  s = s.replace(/\s+/g, " ");

  return s.trim();
}

export function clampTtsPlainText(
  plain: string,
  max = STRATA_ELABORATED_TTS_MAX_CHARS
): { text: string; truncated: boolean } {
  if (plain.length <= max) return { text: plain, truncated: false };

  return { text: plain.slice(0, max), truncated: true };
}

/** Spoken-word rate for rough listening length (same idea as `RabbitHoleTTSButton`). */
export const STRATA_TTS_EST_PLAYBACK_WORDS_PER_SEC = 2.5;

/** Conservative characters per wall-clock second for typical hosted TTS round-trips. */
const STRATA_TTS_EST_GENERATION_CHARS_PER_SEC = 400;

export function formatTtsDurationLabel(seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const rounded = Math.max(1, Math.round(seconds));
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;

  if (mins === 0) return `${secs}s`;

  return `${mins}m ${secs.toString().padStart(2, "0")}s`;
}

/**
 * Estimates from the exact plain string that will be sent to `/api/ai/tts` (after markdown strip + clamp).
 */
export function estimateStrataElaboratedTtsDurations(plainSentToTts: string): {
  estimatedPlaybackSeconds: number | null;
  estimatedGenerationSeconds: number | null;
} {
  const trimmed = plainSentToTts.trim();

  if (!trimmed) {
    return { estimatedPlaybackSeconds: null, estimatedGenerationSeconds: null };
  }
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  const estimatedPlaybackSeconds = Math.ceil(words / STRATA_TTS_EST_PLAYBACK_WORDS_PER_SEC);
  const estimatedGenerationSeconds = Math.max(
    2,
    Math.ceil(trimmed.length / STRATA_TTS_EST_GENERATION_CHARS_PER_SEC)
  );

  return { estimatedPlaybackSeconds, estimatedGenerationSeconds };
}

export async function sha256HexUtf8(text: string): Promise<string> {
  const enc = new TextEncoder();
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(text));

  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function parsePayloadAtKey(
  contentJson: Record<string, unknown> | null | undefined,
  key: string
): StrataElaboratedTtsPayload | null {
  if (!contentJson) return null;
  const raw = contentJson[key];

  if (!raw || typeof raw !== "object") return null;
  const parsed = StrataElaboratedTtsPayloadSchema.safeParse(raw);

  return parsed.success ? parsed.data : null;
}

/** Verbatim / full narration: dedicated slot, else legacy `_strataElaboratedTts`. */
export function parseStrataElaboratedTtsFull(
  contentJson: Record<string, unknown> | null | undefined
): StrataElaboratedTtsPayload | null {
  return (
    parsePayloadAtKey(contentJson, STRATA_ELABORATED_TTS_FULL_KEY) ??
    parsePayloadAtKey(contentJson, STRATA_ELABORATED_TTS_JSON_KEY)
  );
}

export function parseStrataElaboratedTtsSummary(
  contentJson: Record<string, unknown> | null | undefined
): StrataElaboratedTtsPayload | null {
  return parsePayloadAtKey(contentJson, STRATA_ELABORATED_TTS_SUMMARY_KEY);
}

/**
 * @deprecated Use {@link parseStrataElaboratedTtsFull} or {@link parseStrataElaboratedTtsSummary}.
 */
export function parseStrataElaboratedTts(
  contentJson: Record<string, unknown> | null | undefined
): StrataElaboratedTtsPayload | null {
  return parseStrataElaboratedTtsFull(contentJson);
}

export function mergeStrataElaboratedTtsSlotIntoContentJson(
  contentJson: Record<string, unknown> | null | undefined,
  slot: StrataElaboratedTtsSlot,
  payload: StrataElaboratedTtsPayload
): Record<string, unknown> {
  const key = STRATA_ELABORATED_TTS_SLOT_KEYS[slot];
  const base: Record<string, unknown> = { ...(contentJson ?? {}) };

  if (slot === "full") {
    delete base[STRATA_ELABORATED_TTS_JSON_KEY];
  }

  return {
    ...base,
    [key]: payload,
  };
}

/**
 * @deprecated Use {@link mergeStrataElaboratedTtsSlotIntoContentJson} with slot `"full"`.
 * Writes only the full slot (not legacy key); new reads still resolve legacy via {@link parseStrataElaboratedTtsFull}.
 */
export function mergeStrataElaboratedTtsIntoContentJson(
  contentJson: Record<string, unknown> | null | undefined,
  payload: StrataElaboratedTtsPayload
): Record<string, unknown> {
  return mergeStrataElaboratedTtsSlotIntoContentJson(contentJson, "full", payload);
}

const ALL_STRATA_TTS_JSON_KEYS = [
  STRATA_ELABORATED_TTS_JSON_KEY,
  STRATA_ELABORATED_TTS_SUMMARY_KEY,
  STRATA_ELABORATED_TTS_FULL_KEY,
] as const;

/**
 * After a model run overwrites elaborated, keep only LLM artifacts (drop any prior inline TTS blob).
 */
export function buildElaboratedContentJsonAfterModel(
  artifacts: Record<string, unknown> | null | undefined
): Record<string, unknown> | null {
  if (!artifacts || Object.keys(artifacts).length === 0) return null;
  const next = { ...artifacts };

  for (const k of ALL_STRATA_TTS_JSON_KEYS) {
    delete next[k];
  }

  return Object.keys(next).length > 0 ? next : null;
}
