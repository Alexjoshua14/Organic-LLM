"use client";

import { useCallback, useRef, Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@clerk/nextjs";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { nanoid } from "nanoid";

import Page from "@/components/layout/page";
import { ChatThread } from "@/components/chat/chat-thread";
import { CoreInput } from "@/components/chat/core-input";
import {
  Conversation,
  ConversationScrollButton,
} from "@/components/third-party/ai-elements/conversation";
import { ChatModel, DEFAULT_CHAT_MODEL } from "@/lib/schemas/chat";
import { isClientPIIRedactionEnabled, redactUIMessages } from "@/lib/pii/redact";
import { remyTranscript } from "@/lib/remy/transcript";

// The old browser cache has no owner or lifecycle revision. Never replay it, even
// for an authenticated visitor. This temporary conversation lasts only until unmount.
function RemyTmpPageContent() {
  const [chatId] = useState(() => nanoid());
  const initialDraft = useSearchParams().get("initialMessage") ?? undefined;
  const selectedModelRef = useRef<ChatModel>(DEFAULT_CHAT_MODEL);
  const useWebSearchRef = useRef(false);
  const useMemoriesRef = useRef(false);

  const { messages, sendMessage, stop, status, setMessages } = useChat({
    id: chatId,
    transport: new DefaultChatTransport({
      api: "/api/ai/remy",
      prepareSendMessagesRequest({ messages, id }) {
        const transcript = remyTranscript(messages, "client");

        return {
          body: {
            messages: isClientPIIRedactionEnabled() ? redactUIMessages(transcript) : transcript,
            id,
            memory: false,
            persistToSupabase: false,
            isTmpChat: true,
          },
        };
      },
    }),
  });

  const handleStop = useCallback(async () => {
    await stop();
    setMessages((previous) => {
      const index = previous.findLastIndex((message) => message.role === "user");

      return index === -1 ? previous : previous.slice(0, index);
    });
  }, [stop, setMessages]);

  return (
    <Page>
      <div className="max-w-[calc(100dvw-2rem)] md:max-w-[calc(100dvw-18rem)] lg:max-w-4xl w-full h-full">
        <div
          className={[
            "w-full",
            "max-w-232",
            "h-full",
            "max-h-[calc(100dvh-2rem)]",
            "flex",
            "items-center",
            "justify-center",
            "overflow-hidden",
            "overscroll-x-none",
            "relative",
          ].join(" ")}
        >
          <Conversation
            className={[
              "h-full",
              "w-232",
              "relative",
              "flex",
              "flex-col",
              "items-center",
              "overflow-x-hidden",
              "overscroll-x-none",
            ].join(" ")}
            style={{ paddingBottom: "8rem" }}
          >
            <ChatThread messages={messages} status={status} />
            <ConversationScrollButton className="bottom-40" />
          </Conversation>
          {/* Use the same isolated composer mode as the lab. No saved preferences,
              thread references, draft routing or context-budget requests. */}
          <CoreInput
            labPreview
            hideWebMemorySpeechToggles
            defaultMemories={false}
            defaultWebSearch={false}
            showContextBudget={false}
            initialDraft={initialDraft}
            className="absolute bottom-1 md:bottom-4 px-4 sm:px-7 w-full"
            modelRef={selectedModelRef}
            sendMessage={sendMessage}
            status={status}
            stop={handleStop}
            useMemoriesRef={useMemoriesRef}
            useWebSearchRef={useWebSearchRef}
          />
        </div>
      </div>
    </Page>
  );
}

export default function RemyTmpPage() {
  const { isLoaded, userId, sessionId } = useAuth();
  const loading = (
    <Page>
      <div className="flex items-center justify-center h-full">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    </Page>
  );

  if (!isLoaded) return loading;
  if (!userId) return <Page>Sign in to chat with Remy.</Page>;

  return (
    <Suspense fallback={loading}>
      <RemyTmpPageContent key={sessionId ?? userId} />
    </Suspense>
  );
}
