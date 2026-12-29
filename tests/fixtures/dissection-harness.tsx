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
import { SidebarProvider, SidebarTrigger } from "@/components/third-party/ui/sidebar";
import { ChatContext } from "@/lib/context/chat-context";
import { TTSProvider } from "@/lib/context/tts-context";
import { cn } from "@/lib/utils";

/**
 * The real Chat on its real page, under the shell's fixed controls, for checking Dissection in a
 * browser engine (tests/e2e/dissection.spec.ts). Synthetic thread, no server or account.
 * Query params: `surface` (chat | arcadia), `sidebar` (open | closed).
 */
const params = new URLSearchParams(window.location.search);
const arcadia = params.get("surface") === "arcadia";
const sidebarOpen = params.get("sidebar") === "open";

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

const benchmark = params.has("benchmark");
const turns = benchmark ? 111 : 6;

function question(turn: number) {
  const title = `How does a rainbow form? Part ${turn + 1}`;

  if (!params.has("paste") || turn !== turns - 2) return title;

  // A large paste within the most recent page, including a blank line inside a fence.
  return [
    title,
    "~~~text\nRed light\n\nViolet light\n~~~",
    ...Array.from(
      { length: 240 },
      (_, i) => `## Sample ${i + 1}\n\n**Observation** — ${PARAGRAPH}`
    ),
    "End of the [observations](https://example.org/optics).",
  ].join("\n\n");
}

const messages = Array.from({ length: turns }, (_, turn): UIMessage[] => [
  {
    id: `user-${turn}`,
    role: "user",
    parts: [{ type: "text", text: question(turn) }],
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
  ...(params.has("paged")
    ? {
        messages: messages.slice(params.has("short") ? -2 : -10),
        olderCursor: "page-one",
        newerCursor: "last",
      }
    : { messages }),
};

/** SessionShell's fixed controls and page box, without its session, cookies and voice. */
function Shell({ children }: { children: ReactNode }) {
  return (
    <ChatContext.Provider value={chatContextValue}>
      <TTSProvider>
        <SidebarProvider defaultOpen={sidebarOpen}>
          {sidebarOpen ? <div className="hidden w-64 shrink-0 md:block" /> : null}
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

function application(data: typeof chatData) {
  const chat = (
    <div key={data.thread.id} className="w-full h-full">
      <Chat
        chatData={data}
        {...(arcadia ? { endpoint: "/api/chat", experience: "arcadia" as const } : {})}
      />
    </div>
  );

  return (
    <Providers>
      <Shell>
        <Page>
          {arcadia ? (
            <ArcadiaPersistentHost>
              <ArcadiaThreadMeta
                initialHasSubagentThreads={false}
                initialMultitaskView={false}
                orchestratorThreadId={data.thread.id}
                threadId={data.thread.id}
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
}

const root = createRoot(document.getElementById("root")!);

function openThread() {
  const view = application(chatData);

  if (benchmark) performance.mark("arcadia:open");
  root.render(view);
}

if (params.has("switch")) {
  // Keep the persistent host and shell, remount the thread like a new [slug] segment.
  // Different row IDs prevent the previous thread from satisfying the readiness check.
  root.render(
    application({
      ...chatData,
      thread: { ...chatData.thread, id: "00000000-0000-4000-8000-000000000879" },
      messages: chatData.messages.map((message, index) => ({ ...message, id: `prior-${index}` })),
    })
  );
  window.addEventListener("switch-thread", openThread, { once: true });
} else {
  openThread();
}
