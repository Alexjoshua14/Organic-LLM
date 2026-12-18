import type { StrataChanges } from "@/lib/strata/save-queue";

// Next limits an action to 1 MiB including its multipart envelope. The same note
// can appear as editable blocks, source text, the corpus and a generation baseline.
const MAX_WIRE_BYTES = 960 * 1024;
const MAX_DECODED_BYTES = 4 * 1024 * 1024;
const COMPRESS_AT = 96 * 1024;

export class StrataSaveTooLarge extends Error {
  constructor() {
    super("The page is too large to sync.");
    this.name = "StrataSaveTooLarge";
  }
}

/** Compression is only a transport optimization. The stored section shape is unchanged. */
export async function encodeStrataChanges(changes: StrataChanges): Promise<StrataChanges | Blob> {
  const json = JSON.stringify(changes);

  if (json.length < COMPRESS_AT / 3) return changes;
  const raw = new Blob([json]);

  if (raw.size < COMPRESS_AT) return changes;
  if (raw.size > MAX_DECODED_BYTES) throw new StrataSaveTooLarge();
  if (typeof CompressionStream !== "undefined") {
    try {
      const packed = await new Response(
        raw.stream().pipeThrough(new CompressionStream("gzip"))
      ).blob();

      if (packed.size < raw.size && packed.size <= MAX_WIRE_BYTES) return packed;
    } catch {
      // Some older browsers expose CompressionStream without gzip support.
    }
  }
  if (raw.size > MAX_WIRE_BYTES) throw new StrataSaveTooLarge();

  return changes;
}

/** Called after authentication, before the ordinary action schema validates the fields. */
export async function decodeStrataChanges(input: StrataChanges | Blob): Promise<unknown> {
  if (!(input instanceof Blob)) return input;
  if (input.size > MAX_WIRE_BYTES) throw new StrataSaveTooLarge();
  const reader = input.stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0;
  let text = "";

  try {
    for (;;) {
      const chunk = await reader.read();

      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > MAX_DECODED_BYTES) throw new StrataSaveTooLarge();
      text += decoder.decode(chunk.value, { stream: true });
    }

    return JSON.parse(text + decoder.decode());
  } finally {
    await reader.cancel().catch(() => {});
  }
}
