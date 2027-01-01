import { useState } from "react";
import { createRoot } from "react-dom/client";

import { BrowserLab } from "./browser-lab";

import SubagentCardLabPage from "@/app/sandbox/subagents/cards/page";
import { OrganicAgent, type AgentDotState } from "@/components/agents/organic-agent";

function MarkHarness() {
  const [state, setState] = useState<AgentDotState>("idle");

  return (
    <main>
      {(["idle", "working", "waiting", "blocked", "complete"] as const).map((key) => (
        <button key={key} type="button" onClick={() => setState(key)}>
          {key}
        </button>
      ))}
      <div className="size-14" data-holder>
        <OrganicAgent name="Garden" className="size-full" state={state} />
      </div>
      <OrganicAgent label="Center" size="hero" state={state} />
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  new URLSearchParams(location.search).has("lab") ? (
    <BrowserLab>
      <SubagentCardLabPage />
    </BrowserLab>
  ) : (
    <MarkHarness />
  )
);
