import type { UIMessage } from "ai";
import type { ReactNode } from "react";

import "./zod-first";

import { createRoot } from "react-dom/client";

import { chatContextValue } from "./browser-lab";
import { DESKTOP_SIDEBAR_TRIGGER_CLASS, PHONE_SIDEBAR_TRIGGER_CLASS } from "./shell-chrome";

import {
  ArcadiaPersistentHost,
  ArcadiaThreadMeta,
} from "@/app/sandbox/arcadia/_components/multitask-host";
import { Providers } from "@/app/providers";
import { Chat } from "@/components/chat/chat";
import { glass } from "@/components/design-system/primitives";
import { ControlCluster } from "@/components/layout/countrol-cluster";
import Page from "@/components/layout/page";
import { Sidebar } from "@/components/sidebar/sidebar";
import { SidebarProvider, SidebarTrigger } from "@/components/third-party/ui/sidebar";
import { ChatContext } from "@/lib/context/chat-context";
import { TTSProvider } from "@/lib/context/tts-context";
import { cn } from "@/lib/utils";

/**
 * The real Chat on its real page, under the shell's fixed controls, for checking Dissection in a
 * browser engine (tests/e2e/dissection.spec.ts). Synthetic thread, no server or account.
 * Query params: `surface` (chat | arcadia), `sidebar` (open | closed | interactive).
 */
const params = new URLSearchParams(window.location.search);
const arcadia = params.get("surface") === "arcadia";
const interactive = params.get("sidebar") === "interactive";
const sidebarOpen = interactive || params.get("sidebar") === "open";

const THREAD_ID = "00000000-0000-4000-8000-000000000878";
const PARAGRAPH =
  "Sunlight bends as it enters a raindrop, reflects off the back, and bends again on the way out. Each color leaves at its own angle, so each drop sends one color to your eye.";

/** The budget part a reply is saved with, so every section of the card has content to scroll. */
const contextBudget = {
  modelId: "anthropic/claude-sonnet-5.6",
  contextWindowTokens: 1_000_000,
  reservedOutputTokens: 8_000,
  inputBudgetTokens: 992_000,
  nextSubmitTokens: 18_800,
  remainingInputTokens: 973_200,
  fillRatio: 0.019,
  contextMessageLimit: 50,
  packedMessageCount: 3,
  totalThreadMessages: 4,
  includesRollingSummary: false,
  segments: [
    { id: "conversation", label: "Conversation", tokens: 1_800, color: "var(--primary)" },
    { id: "system", label: "System prompt", tokens: 17_000, color: "var(--border)" },
  ],
  activeToolNames: ["web_search", "search_memories", "delegate_to_model"],
  lastTurn: {
    inputTokens: 18_800,
    memoryTokens: 0,
    memoriesInjected: 0,
    contextMessageIds: ["user-0", "reply-0"],
    usage: {
      inputTokens: 18_900,
      cachedInputTokens: 12_000,
      cacheWriteTokens: 1_200,
      outputTokens: 800,
      costUsd: 0.0284,
      costSource: "gateway",
      modelCalls: 1,
      complete: true,
    },
  },
};

const messages = Array.from({ length: 6 }, (_, turn): UIMessage[] => [
  {
    id: `user-${turn}`,
    role: "user",
    parts: [{ type: "text", text: `How does a rainbow form? Part ${turn + 1}` }],
  },
  {
    id: `reply-${turn}`,
    role: "assistant",
    parts: [
      {
        type: "text",
        text: `## How sunlight and raindrops create a rainbow\n\n${`${PARAGRAPH}\n\n`.repeat(4)}`,
      },
      { type: "data-context-budget", id: "context-budget", data: contextBudget } as never,
    ],
  },
]).flat();

const chatData = {
  thread: {
    id: THREAD_ID,
    title: "Rainbow formation",
    active_stream_id: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  },
  messages,
};

/** SessionShell's fixed controls and page box, without its session, cookies and voice. */
function Shell({ children }: { children: ReactNode }) {
  return (
    <ChatContext.Provider value={chatContextValue}>
      <TTSProvider>
        <SidebarProvider defaultOpen={sidebarOpen}>
          {interactive ? (
            <Sidebar />
          ) : sidebarOpen ? (
            <div className="hidden w-64 shrink-0 md:block" />
          ) : null}
          <ControlCluster />
          <main className="app-shell grow w-full overflow-hidden bg-transparent h-full min-h-dvh">
            <div
              className={cn(glass(), PHONE_SIDEBAR_TRIGGER_CLASS)}
              data-mobile-nav-chrome="sidebar-trigger"
            >
              <SidebarTrigger />
            </div>
            <div className={DESKTOP_SIDEBAR_TRIGGER_CLASS}>
              <SidebarTrigger />
            </div>
            {children}
          </main>
        </SidebarProvider>
      </TTSProvider>
    </ChatContext.Provider>
  );
}

const chat = (
  <div className="w-full h-full">
    <Chat
      chatData={chatData}
      {...(arcadia ? { endpoint: "/api/chat", experience: "arcadia" as const } : {})}
    />
  </div>
);

createRoot(document.getElementById("root")!).render(
  <Providers>
    <Shell>
      <Page>
        {arcadia ? (
          <ArcadiaPersistentHost>
            <ArcadiaThreadMeta
              initialHasSubagentThreads={false}
              initialMultitaskView={false}
              orchestratorThreadId={THREAD_ID}
              threadId={THREAD_ID}
            />
            {chat}
          </ArcadiaPersistentHost>
        ) : (
          chat
        )}
      </Page>
    </Shell>
  </Providers>
);
