import type { ReactNode } from "react";
import type { ChatSnapshot } from "@/lib/chat/thread-message-page";

import "./zod-first";

import { createRoot } from "react-dom/client";

import { arcadiaMessages } from "./arcadia-sample";
import { chatContextValue } from "./browser-lab";
import { DESKTOP_SIDEBAR_TRIGGER_CLASS, PHONE_SIDEBAR_TRIGGER_CLASS } from "./shell-chrome";

import {
  ArcadiaPersistentHost,
  ArcadiaThreadMeta,
} from "@/app/sandbox/arcadia/_components/multitask-host";
import { Providers } from "@/app/providers";
import { Chat } from "@/components/chat/chat";
import { ChatThread } from "@/components/chat/chat-thread";
import { Conversation } from "@/components/third-party/ai-elements/conversation";
import { glass } from "@/components/design-system/primitives";
import { ControlCluster } from "@/components/layout/countrol-cluster";
import Page from "@/components/layout/page";
import { SidebarProvider, SidebarTrigger } from "@/components/third-party/ui/sidebar";
import { ChatContext } from "@/lib/context/chat-context";
import { TTSProvider } from "@/lib/context/tts-context";
import { setPerfConsentOn, setPerfSessionAllowed } from "@/lib/perf/enabled";
import { startJourney } from "@/lib/perf/trace-store";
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
const benchmark = params.has("benchmark");
const reporting = params.has("reporting");

if (reporting) {
  setPerfSessionAllowed(true);
  setPerfConsentOn(true);
}
const messages = arcadiaMessages(6, params.has("paste"));
const example: ChatSnapshot = {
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

// Only the untimed previous thread and the dissection tests use the local example.
// The load suite supplies the page's real serialized props, either here or via fetch.
const snapshot = (window as Window & { arcadiaSnapshot?: ChatSnapshot }).arcadiaSnapshot;

if (benchmark && !params.has("network") && !snapshot)
  throw new Error("Missing Arcadia load fixture");
const chatData = snapshot ?? example;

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

function application(data: ChatSnapshot, previous = false) {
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
        {(benchmark || reporting) && previous && (
          <button className="fixed top-1/2 left-1/2 z-50" type="button" onClick={openThread}>
            Open next thread
          </button>
        )}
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

async function openThread() {
  if (benchmark) performance.mark("arcadia:open");
  if (reporting && params.has("switch")) startJourney("thread-switch", "sidebar-thread");
  let data = chatData;

  if (params.has("network")) {
    const response = await fetch("/__fixture__/arcadia", { cache: "no-store" });

    if (!response.ok) throw new Error("Thread response failed");
    data = await response.json();
    performance.mark("arcadia:response");
  }
  if (reporting) {
    history.replaceState(null, "", `/sandbox/arcadia/${data.thread.id}`);
    if (!params.has("switch"))
      startJourney("load", "document:" + location.pathname, { startedAt: 0 });
  }
  root.render(application(data));
}

if (params.has("transcript")) {
  performance.mark("arcadia:open");
  root.render(
    <Providers>
      <ChatContext.Provider value={chatContextValue}>
        <TTSProvider>
          <Conversation className="flex h-dvh flex-col">
            <ChatThread
              messages={chatData.messages}
              chatId={chatData.thread.id}
              status="ready"
              history={{
                threadId: chatData.thread.id,
                cursor: chatData.olderCursor ?? null,
                prepend: () => {},
              }}
            />
          </Conversation>
        </TTSProvider>
      </ChatContext.Provider>
    </Providers>
  );
} else if (params.has("switch")) {
  // Keep the persistent host and shell, remount the thread like a new [slug] segment.
  // Different row IDs prevent the previous thread from satisfying the readiness check.
  root.render(
    application(
      {
        ...example,
        thread: { ...example.thread, id: "00000000-0000-4000-8000-000000000879" },
        messages: example.messages.map((message, index) => ({ ...message, id: `prior-${index}` })),
      },
      true
    )
  );
  window.addEventListener("switch-thread", openThread, { once: true });
} else {
  void openThread();
}
