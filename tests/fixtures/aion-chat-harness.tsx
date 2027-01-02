import type { ChatSnapshot } from "@/lib/chat/thread-message-page";
import type { SubagentBoardEntry } from "@/lib/arcadia/multitask/board-sync";

import "./zod-first";

import { createRoot } from "react-dom/client";

import { arcadiaMessages } from "./arcadia-sample";
import { ChatShell } from "./chat-shell";

import {
  ArcadiaPersistentHost,
  ArcadiaThreadMeta,
} from "@/app/sandbox/arcadia/_components/multitask-host";
import { AionPresenceProvider } from "@/app/sandbox/aion/_components/aion-presence-provider";
import { AionShell } from "@/app/sandbox/aion/_components/aion-shell";
import { Providers } from "@/app/providers";
import { AppThemeProvider } from "@/app/theme-provider";
import { AionLauncherProvider } from "@/components/aion-launcher/aion-launcher";
import { Chat } from "@/components/chat/chat";
import Page from "@/components/layout/page";
import { OnboardingHost } from "@/components/onboarding/onboarding-host";
import { ArchetypeProvider } from "@/lib/context/archetype-context";

const params = new URLSearchParams(window.location.search);
const arcadia = params.get("surface") === "arcadia";
const id = "00000000-0000-4000-8000-000000000879";
const mira: SubagentBoardEntry = {
  agentId: "agent-planner",
  threadId: "child",
  name: "Mira",
  role: "planner",
  status: "done",
  statusAt: null,
  latestGoalId: "goal-1",
  goal: "Find astronomy workshops for the school trip",
  outcome: "Three workshops have space for the class.",
  calls: [
    {
      id: "search",
      tool: "web_search",
      sources: Array.from({ length: 10 }, (_, i) => ({
        title: `Workshop ${i + 1}`,
        url: `https://example.org/workshops/${i + 1}`,
      })),
    },
  ],
};

const browser: Window = window;
const fetchOriginal = browser.fetch.bind(browser);
browser.fetch = (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (url.endsWith("/arcadia/subagents")) {
    return Promise.resolve(Response.json({ orchestratorThreadId: id, subagents: [mira] }));
  }
  if (url.endsWith("/arcadia/messages?before=earlier")) {
    return Promise.resolve(
      Response.json({ messages: messages.slice(0, 6), olderCursor: null, newerCursor: "last" })
    );
  }
  return fetchOriginal(input, init);
};

// An earlier assignment followed by several unrelated turns.
const messages = arcadiaMessages(6);
messages[4].parts = [{ type: "text", text: "Can Mira find workshops for the school trip?" }];
messages[5].parts = [
  { type: "text", text: "Mira will check which workshops have space." },
  {
    type: "tool-dispatch_subagent",
    toolCallId: "call-1",
    state: "output-available",
    input: { brief: mira.goal },
    output: {
      success: true,
      agentId: mira.agentId,
      name: mira.name,
      goalId: mira.latestGoalId,
      threadId: mira.threadId,
    },
  },
];

const chatData: ChatSnapshot = {
  thread: {
    id,
    title: "Science class",
    active_stream_id: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  },
  ...(params.has("latest")
    ? { messages: messages.slice(6), olderCursor: "earlier", newerCursor: "last" }
    : { messages }),
};

const thread = (
  <ArcadiaPersistentHost inlineToggle={!arcadia}>
    <ArcadiaThreadMeta
      initialHasSubagentThreads
      initialMultitaskView={false}
      orchestratorThreadId={id}
      threadId={id}
    />
    {arcadia ? (
      <div className="w-full h-full">
        <Chat chatData={chatData} endpoint="/api/chat" experience="arcadia" />
      </div>
    ) : (
      <AionShell chatData={chatData} />
    )}
  </ArcadiaPersistentHost>
);

createRoot(document.getElementById("root")!).render(
  <AppThemeProvider>
    <Providers>
      <AionLauncherProvider>
        <OnboardingHost>
          <ChatShell sidebarOpen={false}>
            {arcadia ? (
              <Page>{thread}</Page>
            ) : (
              <ArchetypeProvider>
                <AionPresenceProvider initialThreadId={id}>
                  <Page className="overflow-hidden pt-0 px-0">{thread}</Page>
                </AionPresenceProvider>
              </ArchetypeProvider>
            )}
          </ChatShell>
        </OnboardingHost>
      </AionLauncherProvider>
    </Providers>
  </AppThemeProvider>
);
