import { createRoot } from "react-dom/client";

import { BrowserLab } from "./browser-lab";

import JevStagePrototypePage from "@/app/sandbox/prototypes/jev-stage/page";
import { Sidebar, SidebarTrigger } from "@/components/third-party/ui/sidebar";
import { emptyJevStageBundle } from "@/lib/jev-stage/schema";

// Load a saved turn through the real Jev page, without a session or live request.
const bundle = emptyJevStageBundle();

bundle.stage.messages = [
  { id: crypto.randomUUID(), role: "user", text: "Plan the garden." },
  {
    id: crypto.randomUUID(),
    role: "assistant",
    text: Array.from(
      { length: 24 },
      (_, i) =>
        `**Bed ${i + 1}**\n\nLeave a path next to the raised beds. Mulch after planting, then check for dry soil and water the seedlings before the first warm afternoon.`
    ).join("\n\n"),
  },
];
const originalFetch = window.fetch;

window.fetch = (input, init) =>
  input === "/api/prototypes/jev-stage"
    ? Promise.resolve(Response.json({ ...bundle, approvals: [] }))
    : originalFetch(input, init);

// Match the viewport constraints in RootLayout and SessionShell.
document.documentElement.classList.add("h-full", "overflow-hidden");
document.body.classList.add("h-dvh", "max-w-dvw", "overflow-hidden");

createRoot(document.getElementById("root")!).render(
  <BrowserLab>
    <Sidebar />
    <SidebarTrigger className="absolute left-0 top-0 z-50" />
    <main className="app-shell grow w-full overflow-hidden h-full min-h-dvh">
      <JevStagePrototypePage />
    </main>
  </BrowserLab>
);
