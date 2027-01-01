import type { StrataSectionKey } from "@/lib/schemas/strata";
import type { StrataChanges } from "@/lib/strata/save-queue";

import { createRoot } from "react-dom/client";

import { BrowserLab } from "./browser-lab";

import JevStagePrototypePage from "@/app/sandbox/prototypes/jev-stage/page";
import { GenUiLabShell } from "@/app/sandbox/prototypes/gen-ui-lab/_components/GenUiLabShell";
import { GenUIRenderer } from "@/components/chat/gen-ui/GenUIRenderer";
import { Sidebar, SidebarTrigger } from "@/components/third-party/ui/sidebar";
import { emptyJevStageBundle } from "@/lib/jev-stage/schema";
import { JEV_STAGE_CHANGED_EVENT } from "@/lib/jev-stage/approval-schema";
import { placeStrataPiece } from "@/lib/jev-stage/strata-piece";
import { FIXTURE_STRATA_PAGE } from "@/lib/schemas/gen-ui/fixtures";
import { buildDefaultBlockMap } from "@/lib/sandbox/gen-ui-lab";
import { sampleStrataPage } from "@/lib/sandbox/gen-ui-strata-sample";
import { buildStrataPageDefaults } from "@/lib/schemas/strata";

const params = new URLSearchParams(location.search);
const bundle = emptyJevStageBundle();
const pageId = crypto.randomUUID();
const data = params.has("empty")
  ? buildStrataPageDefaults(pageId, "Garden field notes")
  : sampleStrataPage();
let revision = 1;

data.page = { ...data.page, id: pageId, revision, owner_id: crypto.randomUUID() };
bundle.stage.messages = [
  {
    id: crypto.randomUUID(),
    role: "user",
    text: "Start a new Strata page for garden field notes.",
  },
  { id: crypto.randomUUID(), role: "assistant", text: "Created the Garden field notes page." },
];

function publish(view: "sources" | "synthesis") {
  bundle.stage = placeStrataPiece(bundle.stage, {
    pageId,
    revision,
    title: data.page.title,
    view,
  })!;
  bundle.stage.revision++;
}

if (params.has("section")) {
  if (params.has("long")) {
    data.sections.refined_text.content +=
      "\n\n" +
      Array.from(
        { length: 32 },
        (_, i) =>
          `### Visit ${i + 1}\n\nLook for signs of new growth. Check moisture before watering.`
      ).join("\n\n");
  }
  bundle.stage = placeStrataPiece(bundle.stage, {
    pageId,
    title: data.page.title,
    revision,
    show: "section",
    section: "refined_text",
  })!;
  bundle.stage.revision++;
} else if (!params.has("before")) publish("sources");
const stats = {
  loads: 0,
  reads: [] as StrataSectionKey[],
  editors: 0,
  saves: 0,
  assistants: 0,
  lastSave: "",
};

Object.assign(window, {
  fixtureStats: stats,
  __fixtureActions: {
    openStageStrataPage(id: string, section?: StrataSectionKey) {
      stats.loads++;
      if (params.has("offline") && stats.loads === 2) throw new Error("Disconnected");
      if (
        params.has("missing") ||
        (params.has("revoked") && stats.loads > 1) ||
        (params.has("retry") && stats.loads === 1) ||
        id !== bundle.stage.widgets[0]?.id
      )
        return null;

      if (section) {
        stats.reads.push(section);
        return {
          pageId,
          title: data.page.title,
          section,
          revision,
          content: data.sections[section].content,
          readOnly: params.has("preview"),
        };
      }
      stats.editors++;
      return { initialData: structuredClone(data), readOnly: params.has("preview") };
    },
    saveStrataChangesAction(changes: StrataChanges) {
      stats.saves++;
      if (changes.pageId !== pageId || changes.baseRevision !== revision)
        return { conflict: true, revision };
      for (const section of changes.sections) data.sections[section.key] = section;
      if (changes.title) data.page.title = changes.title;
      data.page.revision = ++revision;
      stats.lastSave = data.sections.raw_text.content;

      return { conflict: false, revision };
    },
    openStrataAssistantAction(id: string) {
      if (id !== pageId) return null;
      stats.assistants++;
      const now = new Date().toISOString();

      return {
        thread: {
          id: crypto.randomUUID(),
          title: "Field notes",
          active_stream_id: null,
          created_at: now,
          updated_at: now,
        },
        messages: [],
      };
    },
  },
});
for (const show of ["section", "editor"] as const) {
  window.addEventListener("fixture-show-" + show, () => {
    bundle.stage = placeStrataPiece(bundle.stage, {
      pageId,
      title: data.page.title,
      revision,
      ...(show === "section"
        ? { show, section: "refined_text" as const }
        : { show, view: "sources" as const }),
    })!;
    bundle.stage.revision++;
    window.dispatchEvent(new Event(JEV_STAGE_CHANGED_EVENT));
  });
}
window.addEventListener("fixture-refine", () => {
  data.page.revision = ++revision;
  data.sections.refined_text.content += "\n\n## Sunday update\n\nThe seedlings have recovered.";
  publish("sources");
  window.dispatchEvent(new Event(JEV_STAGE_CHANGED_EVENT));
});
window.addEventListener("fixture-save", () => {
  data.page.revision = ++revision;
  data.sections.elaborated.content = "## Saturday’s visit\n\nThe mulched bed retained more water.";
  publish("synthesis");
  window.dispatchEvent(new Event(JEV_STAGE_CHANGED_EVENT));
});

window.fetch = new Proxy(window.fetch, {
  apply(fetch, receiver, args) {
    return args[0] === "/api/prototypes/jev-stage"
      ? Promise.resolve(Response.json({ ...bundle, approvals: [] }))
      : Reflect.apply(fetch, receiver, args);
  },
});

document.documentElement.classList.add("h-full", "overflow-hidden");
document.body.classList.add("h-dvh", "max-w-dvw", "overflow-hidden");
createRoot(document.getElementById("root")!).render(
  <BrowserLab>
    {params.has("gallery") ? (
      <main className="h-dvh w-full overflow-auto">
        <GenUiLabShell
          initialBlocks={buildDefaultBlockMap()}
          pages={["restaurant-card", "strata-page", "strata-section"]}
        />
      </main>
    ) : params.has("shared") ? (
      <GenUIRenderer data={FIXTURE_STRATA_PAGE} />
    ) : (
      <>
        <Sidebar />
        <SidebarTrigger className="absolute left-0 top-0 z-50" />
        <main className="app-shell grow w-full overflow-hidden h-full min-h-dvh">
          <JevStagePrototypePage />
        </main>
      </>
    )}
  </BrowserLab>
);
