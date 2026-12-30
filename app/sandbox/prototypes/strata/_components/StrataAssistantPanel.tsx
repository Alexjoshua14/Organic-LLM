"use client";

import type { StrataPageAssistantSession } from "@/lib/strata/assistant-session";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";

import { openStrataAssistantAction } from "../actions";

import { Button } from "@/components/third-party/ui/button";

function OpeningAssistant() {
  return (
    <p role="status" className="p-inset-lg text-sm text-muted-foreground">
      Opening assistant…
    </p>
  );
}

const Chat = dynamic(() => import("@/components/chat/chat").then((module) => module.SessionChat), {
  loading: OpeningAssistant,
});

type AssistantProps = {
  experience: "strata_hub" | "strata_page";
  strataPageId?: string;
  assistantSession?: StrataPageAssistantSession;
};

export function StrataAssistantPanel(props: AssistantProps) {
  const [attempt, setAttempt] = useState(0);

  return (
    <AssistantRequest
      key={`${props.strataPageId ?? "hub"}:${attempt}`}
      {...props}
      retry={() => setAttempt((current) => current + 1)}
    />
  );
}

function AssistantRequest({
  experience,
  strataPageId,
  assistantSession,
  retry,
}: AssistantProps & { retry: () => void }) {
  const request = useRef<ReturnType<typeof openStrataAssistantAction> | null>(null);
  const [chatData, setChatData] = useState<Awaited<ReturnType<typeof openStrataAssistantAction>>>();

  useEffect(() => {
    let current = true;

    // Reuse the same request if React replays this effect on mount.
    request.current ??= openStrataAssistantAction(strataPageId);
    void request.current.then(
      (data) => {
        if (current) setChatData(data);
      },
      () => {
        if (current) setChatData(null);
      }
    );

    return () => {
      current = false;
    };
  }, [strataPageId]);

  if (chatData === undefined) return <OpeningAssistant />;
  if (!chatData) {
    return (
      <div className="flex h-full min-h-48 flex-col items-center justify-center gap-stack-md p-inset-lg text-center text-sm text-muted-foreground">
        <p role="alert">Couldn’t open the assistant. Check your connection and try again.</p>
        <Button type="button" variant="outline" className="min-h-11" onClick={retry}>
          Try again
        </Button>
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
