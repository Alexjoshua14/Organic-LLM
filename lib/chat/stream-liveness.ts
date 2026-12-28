import "server-only";

import { clearActiveStreamIfUnchanged } from "@/data/supabase/active-streams";
import { createChatResumableStreamContext } from "@/lib/chat/resumable-sse-stream";
import { hasLiveStreamLease } from "@/lib/chat/stream-admission";

/** What `resumable-stream` rejects with when a stream's producer does not answer in a second. */
const PRODUCER_SILENT_MESSAGE = "Timeout waiting for ack";
/**
 * Backstop for that rejection: the library drops it when its one-second timer fires on the dot,
 * and the request would then hang with the composer disabled.
 */
const PRODUCER_SILENT_MS = 2_500;

export type StreamProbe =
  /** The producer answered; `stream` replays and then follows it. */
  | { kind: "live"; stream: ReadableStream<string> }
  /** Redis says the stream finished, or has no record of it. */
  | { kind: "ended" }
  /** The producer is silent and holds no turn lease: it died without finishing. */
  | { kind: "abandoned" }
  /** The producer is silent but its lease is current. It may be busy, or only just gone. */
  | { kind: "unknown" };

export type StreamProbeDeps = {
  silentAfterMs?: number;
  resume: (streamId: string) => Promise<ReadableStream<string> | null | undefined>;
  hasLease: (threadId: string) => Promise<boolean>;
};

const defaultDeps: StreamProbeDeps = {
  resume: async (streamId) =>
    (await createChatResumableStreamContext()).resumeExistingStream(streamId),
  hasLease: (threadId) => hasLiveStreamLease(threadId),
};

/**
 * Whether a stream marker still has a producer behind it.
 *
 * A server killed mid-stream never writes Redis's DONE value, so Redis alone calls the stream
 * live for a day. Silence alone proves nothing either: a loaded server can miss the deadline.
 * Only both together, silence and no current turn lease, count as abandoned. Any other failure
 * (Redis or the database unreachable) throws, because it says nothing about the producer.
 */
export async function probeThreadStream(
  threadId: string,
  streamId: string,
  deps: StreamProbeDeps = defaultDeps
): Promise<StreamProbe> {
  const resuming = deps.resume(streamId);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let gaveUp = false;

  try {
    const stream = await Promise.race([
      resuming,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          gaveUp = true;
          reject(new Error(PRODUCER_SILENT_MESSAGE));
        }, deps.silentAfterMs ?? PRODUCER_SILENT_MS);
      }),
    ]);

    return stream ? { kind: "live", stream } : { kind: "ended" };
  } catch (error) {
    if (!(error instanceof Error) || error.message !== PRODUCER_SILENT_MESSAGE) throw error;
  } finally {
    clearTimeout(timer);
  }
  // A producer that answers after all must not keep a subscription nobody reads.
  if (gaveUp) void resuming.then((late) => late?.cancel()).catch(() => {});

  return { kind: (await deps.hasLease(threadId)) ? "unknown" : "abandoned" };
}

/** For the sweep: true only when the marker's producer is certainly gone. */
export async function isStreamAbandoned(threadId: string, streamId: string): Promise<boolean> {
  const probe = await probeThreadStream(threadId, streamId);

  if (probe.kind === "live") await probe.stream.cancel();

  return probe.kind === "abandoned";
}

/** Clears an abandoned marker, unless a newer turn has replaced it. */
export async function clearAbandonedStream(threadId: string, streamId: string): Promise<boolean> {
  return clearActiveStreamIfUnchanged(threadId, streamId);
}
