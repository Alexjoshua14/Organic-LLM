import type { ChatSnapshot } from "@/lib/chat/thread-message-page";

import "./zod-first";

import { Suspense, use, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { arcadiaMessages, LONG_REPLY } from "./arcadia-sample";
import { chatContextValue } from "./browser-lab";
import { ChatShell } from "./chat-shell";

import {
  ArcadiaPersistentHost,
  ArcadiaThreadMeta,
} from "@/app/sandbox/arcadia/_components/multitask-host";
import { AionPresenceProvider } from "@/app/sandbox/aion/_components/aion-presence-provider";
import { AionShell } from "@/app/sandbox/aion/_components/aion-shell";
import { Providers } from "@/app/providers";
import { Chat } from "@/components/chat/chat";
import { ChatThread } from "@/components/chat/chat-thread";
import { Conversation } from "@/components/third-party/ai-elements/conversation";
import Page from "@/components/layout/page";
import { Sidebar } from "@/components/sidebar/sidebar";
import { ArchetypeProvider } from "@/lib/context/archetype-context";
import { ChatContext } from "@/lib/context/chat-context";
import { TTSProvider } from "@/lib/context/tts-context";
import { setPerfConsentOn, setPerfSessionAllowed } from "@/lib/perf/enabled";
import { startJourney } from "@/lib/perf/trace-store";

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
const benchmark = params.has("benchmark");
const reporting = params.has("reporting");

if (reporting) {
  setPerfSessionAllowed(true);
  setPerfConsentOn(true);
}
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

const turns = Number(params.get("turns") ?? 6);
const messages = arcadiaMessages(turns, params.has("paste"), turns > 6);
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

function application(data: ChatSnapshot, previous = false) {
  const chat = (
    <div key={data.thread.id} className="w-full h-full">
      <Chat
        chatData={data}
        {...(arcadia ? { endpoint: "/api/chat", experience: "arcadia" as const } : {})}
      />
    </div>
  );

  const page =
    surface === "aion" ? (
      <ArchetypeProvider>
        <AionPresenceProvider initialThreadId={data.thread.id}>
          <Page className="overflow-hidden pt-0 px-0">
            <ArcadiaPersistentHost>
              <ArcadiaThreadMeta
                initialHasSubagentThreads={false}
                initialMultitaskView={false}
                orchestratorThreadId={data.thread.id}
                threadId={data.thread.id}
              />
              <AionShell chatData={data} />
            </ArcadiaPersistentHost>
          </Page>
        </AionPresenceProvider>
      </ArchetypeProvider>
    ) : (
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
    );

  return (
    <Providers>
      <ChatShell sidebarOpen={sidebarOpen} sidebar={interactive ? <Sidebar /> : null}>
        {(benchmark || reporting) && previous && (
          <button className="fixed top-1/2 left-1/2 z-50" type="button" onClick={openThread}>
            Open next thread
          </button>
        )}
        {params.get("loading") === "1" ? (
          <Suspense fallback={<div data-page-loading />}>
            {page}
            <SuspendOnEvent />
          </Suspense>
        ) : (
          page
        )}
      </ChatShell>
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
