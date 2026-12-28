import { auth } from "@clerk/nextjs/server";
import { UI_MESSAGE_STREAM_HEADERS } from "ai";

import { createLogger } from "@/lib/logger";
import { clearAbandonedStream, probeThreadStream } from "@/lib/chat/stream-liveness";
import { STREAM_INTERRUPTED, STREAM_STATE_HEADER } from "@/lib/chat/turn-notice";
import { readThreadStreamState } from "@/lib/chat/thread-stream-state";

const logger = createLogger("app/api/chat/[id]/stream/route.ts");
const STREAM_HEADERS = { ...UI_MESSAGE_STREAM_HEADERS, "cache-control": "no-store" };

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const clerkUser = await auth();

  if (!clerkUser || !clerkUser.userId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { id } = await params;

  const chatRes = await readThreadStreamState(id);

  if (chatRes.error) {
    logger.error("GET", "Error reading chat");

    return new Response(null, { status: 500 });
  } else if (chatRes.data === null) {
    logger.error("GET", "Error reading chat: Chat is null");

    return new Response(null, { status: 500 });
  }

  const chat = chatRes.data;

  if (chat.activeStreamId == null) {
    // no content response when there is no active stream
    return new Response(null, { status: 204, headers: STREAM_HEADERS });
  }

  try {
    // The RLS read above proved the caller can see this thread.
    const probe = await probeThreadStream(id, chat.activeStreamId);

    switch (probe.kind) {
      case "live":
        return new Response(probe.stream.pipeThrough(new TextEncoderStream()), {
          headers: STREAM_HEADERS,
        });
      case "ended":
        return new Response(null, { status: 204, headers: STREAM_HEADERS });
      case "abandoned":
        // False when a newer turn replaced the marker; the client's next check finds that one.
        if (await clearAbandonedStream(id, chat.activeStreamId)) {
          logger.warn("GET", "Cleared the marker of a stream whose producer is gone");

          return new Response(null, {
            status: 204,
            headers: { ...STREAM_HEADERS, [STREAM_STATE_HEADER]: STREAM_INTERRUPTED },
          });
        }
    }
  } catch (error) {
    logger.error("GET", "Could not check the active stream", {
      err: error instanceof Error ? error.message : String(error),
    });
  }

  // Not proof of anything: the reply may still be running. The client says so.
  return new Response(null, { status: 503, headers: { "cache-control": "no-store" } });
}
