import type { Metadata } from "next";
import type { ChatSnapshot } from "@/lib/chat/thread-message-page";

import { cache } from "react";

import { getThreadArcadiaMultitaskView } from "@/data/supabase/chat";
import { hasSubagentThreadRows } from "@/data/supabase/subagent-threads";
import { ArcadiaThreadMeta } from "@/app/sandbox/arcadia/_components/multitask-host";
import { readCoreInputInitialSettings } from "@/lib/core-input/server-settings";
import { coreInputScopes } from "@/lib/core-input/scopes";
import { SessionChat } from "@/components/chat/chat";
import { PerfServerPhases } from "@/components/perf/perf-server-phases";
import { loadChat } from "@/lib/chat/chat-store";
import { PERF_DURATIONS, PERF_PHASES } from "@/lib/perf/journeys";
import {
  createRequestPhaseCollector,
  takeServerPhases,
  timeServerPhase,
} from "@/lib/perf/server-phase";
import { resolveChatBrowserTabTitlePrimary } from "@/lib/metadata/resolve-browser-tab-title";
import { tabTitleMetadata } from "@/lib/metadata/tab-title";
import { createLogger } from "@/lib/logger";

const logger = createLogger("app/sandbox/arcadia/[slug]/page.tsx");

const getPhaseCollector = createRequestPhaseCollector;

const loadChatForRequest = cache(async (id: string) =>
  timeServerPhase(getPhaseCollector(), PERF_PHASES.serverLoadChat, () => loadChat(id, "latest"))
);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug: chatId } = await params;
  const res = await loadChatForRequest(chatId);

  if (res.error || res.data === null) {
    return tabTitleMetadata(null, "Arcadia");
  }
  const { thread, messages } = res.data;
  const primary = await timeServerPhase(getPhaseCollector(), PERF_DURATIONS.srvTitle, () =>
    resolveChatBrowserTabTitlePrimary({
      experience: "arcadia",
      thread,
      messages,
    })
  );

  return tabTitleMetadata(primary, "Arcadia");
}

export default async function ArcadiaChatPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug: chatId } = await params;
  const id = chatId;

  // Cookie settings only need the route id — overlap them with the thread read.
  const settingsPromise = timeServerPhase(getPhaseCollector(), PERF_DURATIONS.srvSettings, () =>
    readCoreInputInitialSettings(coreInputScopes.thread("arcadia", id))
  );

  // Observe a rejection immediately, even if the thread fails first. A successful
  // thread still awaits the original promise, preserving Next's request errors.
  void settingsPromise.catch(() => undefined);

  let chatData: ChatSnapshot | null = null;

  try {
    const chatDataRes = await loadChatForRequest(id);

    if (chatDataRes.error || chatDataRes.data === null) {
      throw chatDataRes.error;
    }

    chatData = chatDataRes.data;
  } catch (err) {
    logger.error("ArcadiaChatPage", `Error while loading chat: ${err}`);

    return <div>Chat creation failed</div>;
  }

  const parentId = chatData.thread.parent_thread_id;
  const agentId = chatData.thread.subagent_agent_id;
  const orchestratorThreadId = parentId && agentId ? parentId : id;
  const ownerId = chatData.thread.owner_id;
  // Board metadata and composer cookie are independent once the thread is known.
  const [hasSubagents, parentView, initialComposerSettings] = await Promise.all([
    ownerId
      ? timeServerPhase(getPhaseCollector(), PERF_DURATIONS.srvWorkers, () =>
          hasSubagentThreadRows(orchestratorThreadId, ownerId)
        )
      : Promise.resolve(null),
    orchestratorThreadId !== id
      ? getThreadArcadiaMultitaskView(orchestratorThreadId)
      : Promise.resolve(null),
    settingsPromise,
  ]);
  const initialMultitaskView =
    parentView?.data?.enabled ?? chatData.thread.arcadia_multitask_view === true;

  return (
    <>
      <PerfServerPhases
        journey="to-arcadia"
        phases={[...takeServerPhases(id), ...getPhaseCollector()]}
      />
      <ArcadiaThreadMeta
        threadId={id}
        orchestratorThreadId={orchestratorThreadId}
        viewingSubagentId={parentId && agentId ? agentId : undefined}
        initialMultitaskView={initialMultitaskView}
        initialHasSubagentThreads={hasSubagents ?? undefined}
      />
      <div className="w-full h-full">
        <SessionChat
          initialComposerSettings={initialComposerSettings}
          chatData={chatData}
          endpoint="/api/chat"
          experience="arcadia"
        />
      </div>
    </>
  );
}
