import { ChatProvider } from "@/lib/context/chat-context";
import { editSources, newSource, readSources } from "@/lib/strata/editor-sources";
import { emptyWork, withWork } from "@/lib/strata/work/document";
import { TTSProvider } from "@/lib/context/tts-context";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { ChatMessage } from "@/components/chat/chat-message";
import { ChatThread } from "@/components/chat/chat-thread";
import { Conversation } from "@/components/third-party/ai-elements/conversation";
import { RabbitHoleArticle } from "@/app/rabbitholes/_components/RabbitHoleArticle";
import { StrataPageClient } from "@/app/sandbox/prototypes/strata/_components/StrataPageClient";
import { StrataBrowser } from "@/app/sandbox/prototypes/strata/_components/StrataBrowser";
import { buildStrataPageDefaults } from "@/lib/schemas/strata";

const ownerId = "00000000-0000-4000-8000-000000000001";
const home = "/sandbox/prototypes/strata";

function syntheticPage() {
  const data = buildStrataPageDefaults(
    "00000000-0000-4000-8000-000000000006",
    "Sketchbook",
    ownerId
  );
  data.page.revision = 0;
  const raw = data.sections.raw_text;
  const result = editSources(raw, readSources(raw), {
    type: "append",
    nodes: [
      newSource("user_text", "Field study", "A private introduction. Keep the center unchanged."),
      newSource("user_text", "Second reading", "Flip the grounds."),
      newSource("user_text", "Unshared note", "Not for the model."),
    ],
  });
  if ("error" in result) throw new Error(result.error);
  data.sections.raw_text = result.raw;
  data.sections.refined_text = withWork(data.sections.refined_text, {
    ...emptyWork(),
    direction: "Local preference only.",
  });
  return data;
}

function SyncedPage() {
  const [initial, setInitial] = useState<ReturnType<typeof buildStrataPageDefaults>>();
  useEffect(() => {
    void fetch("/fixture/page")
      .then((r) => r.json())
      .then(setInitial);
  }, []);
  return (
    <div className="h-dvh">
      {initial && (
        <ChatProvider>
          <StrataPageClient dbAvailable initialData={initial} />
        </ChatProvider>
      )}
    </div>
  );
}

function Harness() {
  const [path, setPath] = useState(() => location.hash.slice(1) || home);
  useEffect(() => {
    const route = () => setPath(location.hash.slice(1) || home);
    window.addEventListener("hashchange", route);
    return () => window.removeEventListener("hashchange", route);
  }, []);
  const id = path.slice(home.length + 1);
  if (path.startsWith("message-"))
    return (
      <div className="flex h-dvh flex-col">
        <Conversation>
          <ChatThread
            chatId="thread-1"
            canCapture
            openAtLatest
            status="ready"
            messages={Array.from({ length: 24 }, (_, i) => ({
              id: "reply-" + i,
              role: "assistant",
              parts: [{ type: "text", text: "This is reply " + i }],
            }))}
          />
        </Conversation>
      </div>
    );
  if (id.endsWith("000008")) return <SyncedPage />;
  if (path === "/synced")
    return (
      <ChatProvider>
        <div className="h-dvh">
          <StrataPageClient dbAvailable initialData={syntheticPage()} />
        </div>
      </ChatProvider>
    );
  if (path === "/chat")
    return (
      <ChatMessage
        chatId="thread-1"
        canCapture
        message={{
          id: "reply-4",
          role: "assistant",
          parts: [
            { type: "text", text: "A sentence outside the selected card." },
            {
              type: "tool-search_memories",
              state: "output-available",
              toolCallId: "recalled-1",
              input: {},
              output: {
                success: true,
                query: "Synthetic recall",
                count: 2,
                memories: [
                  { id: "synthetic-1", memory: "Cook for three." },
                  { id: "synthetic-2", memory: "Do not copy this option." },
                ],
              },
            },
            {
              type: "tool-render_gen_ui",
              state: "output-available",
              toolCallId: "recipe",
              input: {},
              output: {
                block: {
                  type: "recipe-card",
                  version: 1,
                  title: "Sunset noodles",
                  sourceUrl: "https://example.org/not-selected",
                  ingredients: [{ name: "Noodles", quantity: "80", unit: "g" }],
                  steps: ["Boil for 3 minutes."],
                },
              },
            },
          ],
        }}
      />
    );
  if (path === "/rabbit")
    return (
      <RabbitHoleArticle
        sessionId="session-3"
        nodeId="node-2"
        title="Broth alternatives"
        takeaways={[]}
        articleHtml="<p>Try two stocks side by side.</p><p>Another sentence to exclude.</p>"
        onBranchClick={() => {}}
        sources={[
          { id: "s1", status: "complete", title: "Field guide", url: "https://example.org/stock" },
          { id: "s2", status: "complete", title: "Other source", url: "https://example.org/other" },
        ]}
      />
    );

  return (
    <div className="h-dvh">
      {id ? (
        <StrataPageClient
          key={id}
          dbAvailable={false}
          initialData={buildStrataPageDefaults(id, "Opening", ownerId)}
        />
      ) : (
        <main className="mx-auto max-w-5xl p-inset-xl">
          <StrataBrowser dbAvailable={false} pages={[]} ownerId={ownerId} />
        </main>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <TTSProvider>
    <Harness />
  </TTSProvider>
);
