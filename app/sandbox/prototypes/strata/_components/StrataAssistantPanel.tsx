"use client";

import type { UIMessage } from "ai";
import type { Thread } from "@/lib/schemas/chat";
import type { StrataPageAssistantSession } from "@/lib/strata/assistant-session";

import dynamic from "next/dynamic";

const Chat = dynamic(() => import("@/components/chat/chat").then((module) => module.Chat), {
  loading: () => (
    <p role="status" className="p-inset-lg text-sm text-muted-foreground">
      Opening assistant…
    </p>
  ),
});

export function StrataAssistantPanel({
  chatData,
  experience,
  strataPageId,
  emptyHint,
  assistantSession,
}: {
  chatData: { thread: Thread; messages: UIMessage[] } | null;
  experience: string;
  strataPageId?: string;
  emptyHint?: string;
  assistantSession?: StrataPageAssistantSession;
}) {
  if (!chatData) {
    return (
      <div className="flex h-full min-h-48 items-center justify-center p-6 text-center text-sm text-muted-foreground">
        {emptyHint ?? "The assistant needs a synced page."}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Chat
        assistantSession={assistantSession}
        chatData={chatData}
        experience={experience}
        persona="strata"
        strataPageId={strataPageId}
      />
    </div>
  );
}
