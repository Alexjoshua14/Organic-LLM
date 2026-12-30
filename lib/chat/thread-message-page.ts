import type { UIMessage } from "ai";
import type { Thread } from "@/lib/schemas/chat";

export const THREAD_MESSAGE_PAGE_SIZE = 10;

/** Missing cursors mean this surface was given the entire thread. */
export type ChatSnapshot = {
  thread: Thread;
  messages: UIMessage[];
  olderCursor?: string | null;
  newerCursor?: string;
};

export type ThreadMessagePage = {
  messages: UIMessage[];
  olderCursor: string | null;
  newerCursor: string;
};

/** Never replace a local draft, live reply or a page that arrived while the request ran. */
export function mergeMessagePage(
  current: UIMessage[],
  page: UIMessage[],
  direction: "before" | "after"
): UIMessage[] {
  const seen = new Set(current.map((message) => message.id));
  const additions = page.filter(({ id }) => {
    if (seen.has(id)) return false;
    seen.add(id);

    return true;
  });

  if (!additions.length) return current;

  return direction === "before" ? [...additions, ...current] : [...current, ...additions];
}
