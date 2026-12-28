/** Response header on a 204 from the resume route: the thread's last reply died unfinished. */
export const STREAM_STATE_HEADER = "x-chat-stream-state";
export const STREAM_INTERRUPTED = "interrupted";

/** What the client knows about a reply it is no longer following. */
export type ChatTurnNotice =
  /** The resume check failed, so the reply may or may not still be running. */
  | "unreachable"
  /** The server confirmed the reply died before it was saved. */
  | "interrupted"
  /** The user pressed stop. That ends this page's view of the reply, not the server's work. */
  | "detached";

const COPY: Record<ChatTurnNotice, string> = {
  unreachable:
    "Couldn’t reconnect to this reply. It may still be running. Your message is saved, so you don’t need to send it again.",
  interrupted:
    "This reply was cut off before it was saved. Your message is still here. Some actions may have gone through, so check before asking again.",
  detached: "You stopped following this reply. It may still finish in the background.",
};

export function chatTurnNoticeCopy(notice: ChatTurnNotice): string {
  return COPY[notice];
}

/**
 * A failed or empty resume check only matters while a message is waiting for its reply; on a
 * finished conversation it would be noise. Stopping is the user's own act, so it always shows.
 */
export function visibleTurnNotice(args: {
  notice: ChatTurnNotice | null;
  status: string;
  lastMessageRole: string | undefined;
}): ChatTurnNotice | null {
  const { notice, status, lastMessageRole } = args;

  if (!notice || status === "submitted" || status === "streaming") return null;
  if (notice !== "detached" && lastMessageRole !== "user") return null;

  return notice;
}
