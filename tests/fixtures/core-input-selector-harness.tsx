import { useRef } from "react";
import { createRoot } from "react-dom/client";

import { BrowserLab, chatContextValue } from "./browser-lab";

import { CoreInputLab } from "@/app/sandbox/prototypes/core-input/_components/core-input-lab";
import { CoreInput } from "@/components/chat/core-input";
import { ChatContext } from "@/lib/context/chat-context";
import { DEFAULT_COMPOSER_MODEL } from "@/lib/chat/composer-tool-defaults";

/**
 * The shipped CoreInput, whole, under a long synthetic thread, for timing how long its pickers
 * take to open in a real engine (tests/e2e/core-input-selector-latency.spec.ts). Query params:
 * `variant` (default | compact), `presentation` (classic | next), `rows` (thread length).
 * Use surface=lab&view=editor for the Next lab, surface=product for named Product stories,
 * or surface=arcadia to include the context meter.
 * Clerk and Next routing are stubbed by tests/fixtures/build-browser-fixture.ts.
 */
const params = new URLSearchParams(window.location.search);
const surface = params.get("surface");
const variant = params.get("variant") === "compact" ? "compact" : "default";
const presentation = params.get("presentation") === "next" ? "next" : "classic";
const rows = Number(params.get("rows") ?? "200");

/** Synthetic thread: glass bubbles so the page has the paint cost a real thread has. */
function Thread() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-stack-md p-inset-md">
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          className="organic-glass-smoke rounded-xl p-inset-md text-sm"
          data-thread-row=""
        >
          {index % 2 === 0
            ? "Which routes work best for a two-day walk along the coast?"
            : "Start at the harbor, follow the cliff path, and take the lower trail back at low tide."}
        </div>
      ))}
    </div>
  );
}

function Harness() {
  const modelRef = useRef(DEFAULT_COMPOSER_MODEL);

  if (surface === "lab" || surface === "product") {
    return (
      <BrowserLab>
        <CoreInputLab />
      </BrowserLab>
    );
  }

  return (
    <ChatContext.Provider value={chatContextValue}>
      <div className="flex h-dvh flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Thread />
        </div>
        <div className="mx-auto w-full max-w-3xl p-inset-md" data-harness-composer="">
          <CoreInput
            {...(presentation === "next" ? { presentation } : {})}
            experience="arcadia"
            variant={variant}
            modelRef={modelRef}
            useWebSearchRef={{ current: false }}
            useMemoriesRef={{ current: true }}
            useSpeechFriendlyRef={{ current: false }}
            defaultWebSearch={false}
            defaultMemories
            sendMessage={async () => {}}
            stop={async () => {}}
            status="ready"
            featureHints={false}
            showContextBudget={surface === "arcadia"}
          />
        </div>
      </div>
    </ChatContext.Provider>
  );
}

if (params.has("benchmark")) performance.mark("arcadia:open");
createRoot(document.getElementById("root")!).render(<Harness />);
