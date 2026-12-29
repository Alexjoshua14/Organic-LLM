import "./zod-first";

import { Suspense, use } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server.browser";

import { arcadiaMessages } from "./arcadia-sample";
import { ChatShell } from "./chat-shell";

import { Providers } from "@/app/providers";
import ChatLayout from "@/app/chat/[slug]/layout";
import ChatLoading from "@/app/chat/[slug]/loading";
import ArcadiaLoading from "@/app/sandbox/arcadia/[slug]/loading";
import {
  ArcadiaPersistentHost,
  ArcadiaThreadMeta,
} from "@/app/sandbox/arcadia/_components/multitask-host";
import { Chat } from "@/components/chat/chat";
import Page from "@/components/layout/page";
import { USER_SETTINGS_STORAGE_KEY } from "@/lib/user-settings";

const params = new URLSearchParams(location.search);
const arcadia = params.get("surface") === "arcadia";
const board = params.has("board");
const thread = {
  id: "00000000-0000-4000-8000-000000000878",
  title: "Rainbow formation",
  active_stream_id: null,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};
if (params.has("classic")) {
  localStorage.setItem(USER_SETTINGS_STORAGE_KEY, JSON.stringify({ classicArcadiaComposer: true }));
}
const messages = params.has("brief")
  ? arcadiaMessages(5).slice(-2)
  : arcadiaMessages(params.has("empty") ? 0 : 5);
if (params.has("brief")) {
  messages[1].parts = [{ type: "text", text: "Raindrops split the sunlight into colors." }];
}
const ready = new Promise<void>((resolve) => {
  window.addEventListener("reveal-thread", () => resolve(), { once: true });
});

// Only the route's data wait is synthetic. The fallback, fixed chrome, editor and chat are real.
function Thread() {
  if (!params.has("direct")) use(ready);
  const chat = (
    <div className="w-full h-full">
      <Chat
        chatData={{ thread, messages, ...(arcadia ? { olderCursor: null } : {}) }}
        {...(arcadia ? { endpoint: "/api/chat", experience: "arcadia" as const } : {})}
      />
    </div>
  );
  if (!arcadia) return <Page>{chat}</Page>;
  return (
    <>
      <ArcadiaThreadMeta
        initialHasSubagentThreads={false}
        initialMultitaskView={board}
        orchestratorThreadId={thread.id}
        threadId={thread.id}
      />
      {chat}
    </>
  );
}

const route = (
  <Suspense fallback={arcadia ? <ArcadiaLoading /> : <ChatLoading />}>
    <Thread />
  </Suspense>
);

const app = (
  <Providers>
    <ChatShell sidebarOpen={params.has("sidebar")}>
      {arcadia ? (
        <Page>
          <ArcadiaPersistentHost
            initialClassicComposer={params.has("classic")}
            defaultMultitaskView={board}
          >
            {route}
          </ArcadiaPersistentHost>
        </Page>
      ) : (
        <ChatLayout>{route}</ChatLayout>
      )}
    </ChatShell>
  </Providers>
);

const root = document.getElementById("root")!;
if (params.has("direct")) {
  // This in-memory bundle has no Next server preloading pass. Prime the lazy
  // board and the empty thread picker before taking the completed route HTML.
  if (board || (arcadia && !messages.length)) {
    renderToString(app);
    await new Promise(requestAnimationFrame);
  }
  root.innerHTML = renderToString(app);
  window.addEventListener("reveal-thread", () => hydrateRoot(root, app), { once: true });
} else {
  createRoot(root).render(app);
}
