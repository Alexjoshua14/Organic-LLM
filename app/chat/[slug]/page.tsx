import type { Metadata } from "next";

import { UIMessage } from "ai";
import { cache } from "react";

import { ChatLoadError } from "./chat-load-error";

import Page from "@/components/layout/page";
import { readCoreInputInitialSettings } from "@/lib/core-input/server-settings";
import { coreInputScopes } from "@/lib/core-input/scopes";
import { SessionChat } from "@/components/chat/chat";
import { PerfServerPhases } from "@/components/perf/perf-server-phases";
import { loadChat } from "@/lib/chat/chat-store";
import { PERF_DURATIONS, PERF_PHASES } from "@/lib/perf/journeys";
import { createRequestPhaseCollector, timeServerPhase } from "@/lib/perf/server-phase";
import { resolveChatBrowserTabTitlePrimary } from "@/lib/metadata/resolve-browser-tab-title";
import { tabTitleMetadata } from "@/lib/metadata/tab-title";
import { Thread } from "@/lib/schemas/chat";
import { createLogger } from "@/lib/logger";

const logger = createLogger(`app/chat/[slug]/page.tsx`);

const getPhaseCollector = createRequestPhaseCollector;

const loadChatForRequest = cache(async (id: string) =>
  timeServerPhase(getPhaseCollector(), PERF_PHASES.serverLoadChat, () => loadChat(id))
);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug: chatId } = await params;
  const res = await loadChatForRequest(chatId);

  if (res.error || res.data === null) {
    return tabTitleMetadata(null, "Chat");
  }
  const { thread, messages } = res.data;
  const primary = await timeServerPhase(getPhaseCollector(), PERF_DURATIONS.srvTitle, () =>
    resolveChatBrowserTabTitlePrimary({
      experience: "chat",
      thread,
      messages,
    })
  );

  return tabTitleMetadata(primary, "Chat");
}

export default async function ChatPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ draft?: string }>;
}) {
  const { slug: chatId } = await params;
  const { draft } = await searchParams;

  const id = chatId;

  // Cookie settings only need the route id — overlap them with the thread read.
  const settingsPromise = timeServerPhase(getPhaseCollector(), PERF_DURATIONS.srvSettings, () =>
    readCoreInputInitialSettings(coreInputScopes.thread("chat", id))
  );

  // Observe a rejection immediately, even if the thread fails first. A successful
  // thread still awaits the original promise, preserving Next's request errors.
  void settingsPromise.catch(() => undefined);

  let chatData: { thread: Thread; messages: UIMessage[] } | null = null;

  try {
    const chatDataRes = await loadChatForRequest(id);

    if (chatDataRes.error || chatDataRes.data === null) {
      throw chatDataRes.error;
    }

    chatData = chatDataRes.data;
  } catch (err) {
    logger.error("ChatPage", `Error while loading chat: ${err}`);

    return <ChatLoadError />;
  }

  const initialComposerSettings = await settingsPromise;

  return (
    <>
      <PerfServerPhases journey="to-chat" phases={getPhaseCollector()} />
      <Page>
        <div className="w-full h-full">
          <SessionChat
            initialComposerSettings={initialComposerSettings}
            chatData={chatData}
            initialDraft={draft}
          />
        </div>
      </Page>
    </>
  );
}
