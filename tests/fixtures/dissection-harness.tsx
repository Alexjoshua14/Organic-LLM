import type { UIMessage } from "ai";
import type { ReactNode } from "react";

import "./zod-first";

import { Suspense, use, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { chatContextValue } from "./browser-lab";
import { DESKTOP_SIDEBAR_TRIGGER_CLASS, PHONE_SIDEBAR_TRIGGER_CLASS } from "./shell-chrome";

import {
  ArcadiaPersistentHost,
  ArcadiaThreadMeta,
} from "@/app/sandbox/arcadia/_components/multitask-host";
import { AionPresenceProvider } from "@/app/sandbox/aion/_components/aion-presence-provider";
import { AionShell } from "@/app/sandbox/aion/_components/aion-shell";
import { Providers } from "@/app/providers";
import { Chat } from "@/components/chat/chat";
import { glass } from "@/components/design-system/primitives";
import { ControlCluster } from "@/components/layout/countrol-cluster";
import Page from "@/components/layout/page";
import { Sidebar } from "@/components/sidebar/sidebar";
import { SidebarProvider, SidebarTrigger } from "@/components/third-party/ui/sidebar";
import { ArchetypeProvider } from "@/lib/context/archetype-context";
import { ChatContext } from "@/lib/context/chat-context";
import { TTSProvider } from "@/lib/context/tts-context";
import { cn } from "@/lib/utils";

/**
 * The real Chat on its real page, under the shell's fixed controls, for checking Dissection in a
 * browser engine (tests/e2e/dissection.spec.ts). Synthetic thread, no server or account.
 * Query params: `surface` (chat | arcadia | aion), `sidebar` (open | closed | interactive),
 * `turns` (more than 6 makes the long replies of a working thread), `stream=1` (the next send streams
 * a reply), `loading=1` (the route's loading boundary; a `suspend-page` event suspends it briefly).
 */
const params = new URLSearchParams(window.location.search);
const surface = params.get("surface");
const arcadia = surface === "arcadia";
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

const turns = Number(params.get("turns") ?? 6);
/** A long working thread: prose, lists, a table and code in every reply. */
const LONG_REPLY = [
  "## How sunlight and raindrops create a rainbow",
  ...Array.from({ length: 5 }, () => PARAGRAPH),
  "### What each drop does",
  ...Array.from(
    { length: 8 },
    (_, i) => `${i + 1}. **Step ${i + 1}** bends \`light\` by a small, *fixed* angle.`
  ),
  "\n| Color | Angle | Band |\n|---|---|---|\n| Red | 42 | Outer |\n| Green | 41 | Middle |\n| Violet | 40 | Inner |",
  "```ts\nexport function angle(color: string) {\n  const angles: Record<string, number> = { red: 42, violet: 40 };\n\n  return angles[color] ?? 41;\n}\n```",
  PARAGRAPH,
].join("\n\n");

/** `stream=1`: the next send streams a synthetic reply, one small chunk every 30ms. */
if (params.get("stream") === "1") {
  const realFetch = window.fetch.bind(window);

  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);

    if (
      init?.method !== "POST" ||
      !/\/api\/(chat|ai\/aion)\/?$/.test(new URL(url, location.href).pathname)
    ) {
      return realFetch(input, init);
    }
    const encoder = new TextEncoder();
    const words = `${LONG_REPLY}\n\n`.repeat(6).split(/(?<= )/);
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (part: unknown) =>
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(part)}\n\n`));

        send({ type: "start", messageId: "reply-live" });
        send({ type: "text-start", id: "t" });
        for (let i = 0; i < words.length; i += 3) {
          send({ type: "text-delta", id: "t", delta: words.slice(i, i + 3).join("") });
          await new Promise((resolve) => setTimeout(resolve, 30));
        }
        send({ type: "text-end", id: "t" });
        send({ type: "finish" });
        controller.close();
      },
    });

    return new Response(body, {
      headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
    });
  }) as typeof fetch;
}

const messages = Array.from({ length: turns }, (_, turn): UIMessage[] => [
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
        text:
          turns > 6
            ? LONG_REPLY
            : `## How sunlight and raindrops create a rainbow\n\n${`${PARAGRAPH}\n\n`.repeat(4)}`,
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

/** Aion's page around the same Chat: its presence, header and persona. */
const aion = (
  <ArchetypeProvider>
    <AionPresenceProvider initialThreadId={THREAD_ID}>
      <Page className="overflow-hidden pt-0 px-0">
        <ArcadiaPersistentHost>
          <ArcadiaThreadMeta
            initialHasSubagentThreads={false}
            initialMultitaskView={false}
            orchestratorThreadId={THREAD_ID}
            threadId={THREAD_ID}
          />
          <AionShell chatData={chatData} />
        </ArcadiaPersistentHost>
      </Page>
    </AionPresenceProvider>
  </ArchetypeProvider>
);

const page =
  surface === "aion" ? (
    aion
  ) : (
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
  );

const SUSPEND_MS = 100;

/** Suspends the page as lazily loaded code would: React hides it, then reveals it again. */
function SuspendOnEvent() {
  const [loading, setLoading] = useState<Promise<void> | null>(null);

  useEffect(() => {
    const suspend = () =>
      setLoading(new Promise<void>((resolve) => setTimeout(resolve, SUSPEND_MS)));

    window.addEventListener("suspend-page", suspend);

    return () => window.removeEventListener("suspend-page", suspend);
  }, []);
  if (loading) use(loading);

  return null;
}

createRoot(document.getElementById("root")!).render(
  <Providers>
    <Shell>
      {params.get("loading") === "1" ? (
        <Suspense fallback={<div data-page-loading />}>
          {page}
          <SuspendOnEvent />
        </Suspense>
      ) : (
        page
      )}
    </Shell>
  </Providers>
);
