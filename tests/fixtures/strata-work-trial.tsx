/** Device-only entry for the standalone trial. Use the real editors and save
 * queue with no account, synthetic results, preloaded data or remote actions. */
import type { StrataPage, StrataPageWithSections } from "@/lib/schemas/strata";
import type { StrataImportDraft } from "@/app/sandbox/prototypes/strata/_components/strata-shell/strata-shell-model";

import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { StrataCreatePageForm } from "@/app/sandbox/prototypes/strata/_components/StrataCreatePageForm";
import { StrataPageCard } from "@/app/sandbox/prototypes/strata/_components/StrataPageCard";
import { StrataShellHeader } from "@/app/sandbox/prototypes/strata/_components/strata-shell/StrataShellHeader";
import { StrataSourceTab } from "@/app/sandbox/prototypes/strata/_components/strata-shell/StrataSourceTab";
import { usePageTextExtraction } from "@/app/sandbox/prototypes/strata/_components/strata-shell/usePageTextExtraction";
import { useStrataDocument } from "@/app/sandbox/prototypes/strata/_components/strata-shell/useStrataDocument";
import { WorkTab } from "@/components/strata/work/WorkTab";
import { Action, actions, muted } from "@/components/strata/work/controls";
import { getLocalStrataPage, listLocalStrataPages, localWorkLabel } from "@/lib/strata/local-store";

const ownerId = "organic-device-trial";
const root = "/sandbox/prototypes/strata/";
function Editor({ initial }: { initial: StrataPageWithSections }) {
  const { documentData, setSections, status, flush, edit } = useStrataDocument(initial, true);
  const { page, sections } = documentData;
  const [sources, setSources] = useState(false);
  const [selected, select] = useState<string>();
  const [adding, setAdding] = useState(false);
  const importDraft = useRef<StrataImportDraft | null>(null);
  const extraction = usePageTextExtraction(page.id, setSections);
  const add = () => {
    setSources(true);
    setAdding(true);
  };
  return (
    <>
      <StrataShellHeader
        title={page.title}
        pageId={page.id}
        status={status}
        localOnly
        onSave={flush}
        onRename={(title) => {
          if (title.trim()) {
            edit({ ...documentData, page: { ...page, title: title.trim() } });
            void flush();
          }
        }}
      />
      <div className={actions}>
        <Action variant={sources ? "outline" : "default"} onClick={() => setSources(false)}>
          Work
        </Action>
        <Action variant={sources ? "default" : "outline"} onClick={() => setSources(true)}>
          Sources
        </Action>
        <span className={muted}>Device trial · no sync or models</span>
      </div>
      {sources ? (
        <StrataSourceTab
          pageId={page.id}
          sections={sections}
          setSections={setSections}
          sourceDocLayout="raw"
          selected={selected}
          setSelected={select}
          localOnlyMode
          reduceMotion
          adding={adding}
          onAddReady={() => setAdding(false)}
          onAddSources={add}
          importDraft={importDraft}
          extraction={extraction}
        />
      ) : (
        <WorkTab sections={sections} setSections={setSections} onAddSources={add} />
      )}
    </>
  );
}
function Library() {
  const [pages, setPages] = useState<{ page: StrataPage; resume?: string }[]>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    let done = false;
    void listLocalStrataPages()
      .then(async (all) => {
        const mine = all.filter((p) => p.owner_id === ownerId && p.id.startsWith("local-"));
        const items = await Promise.all(
          mine.map(async (page) => ({
            page,
            resume: (await localWorkLabel(page.id, ownerId).catch(() => null)) ?? undefined,
          }))
        );
        if (!done) setPages(items);
      })
      .catch(() => {
        if (!done) setError(true);
      });
    return () => {
      done = true;
    };
  }, []);
  return (
    <section className="mx-auto w-full max-w-3xl space-y-stack-xl overflow-y-auto py-inset-xl">
      <h1 className="text-3xl font-medium">Organic · Device trial</h1>
      <p className="leading-relaxed">
        Start with a note, a recipe or a color study. Use Sources for pasted research. Reopen this
        file in the same browser to pick things up again.
      </p>
      <p className={muted}>
        This offline copy has no chat, live research, model calls or cloud sync. Use sample
        material. Clearing browser storage or moving the file can make saved pages unavailable.
      </p>
      {error ? (
        <p role="alert">
          This browser blocked device storage. Open this file directly in a regular browser window.
        </p>
      ) : (
        <StrataCreatePageForm dbAvailable={false} ownerId={ownerId} />
      )}
      <ul>
        {pages.map(({ page, resume }) => (
          <StrataPageCard key={page.id} page={page} deviceOnly resume={resume} />
        ))}
      </ul>
    </section>
  );
}
function Trial() {
  const [view, setView] = useState<"library" | "loading" | "error" | StrataPageWithSections>(
    "loading"
  );
  const [dark, setDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);
  useEffect(() => {
    let sequence = 0;
    async function open() {
      const path = location.hash.slice(1);
      const attempt = ++sequence;
      if (!path.startsWith(root + "local-")) return setView("library");
      setView("loading");
      const page = await getLocalStrataPage(path.slice(root.length)).catch(() => null);
      if (attempt === sequence) setView(page?.page.owner_id === ownerId ? page : "error");
    }
    void open();
    window.addEventListener("hashchange", open);
    return () => {
      ++sequence;
      window.removeEventListener("hashchange", open);
    };
  }, []);
  return (
    <main className="organic-lumen-scope @container mx-auto flex h-dvh max-w-6xl min-w-0 flex-col gap-stack-md overflow-y-auto p-inset-md sm:p-inset-xl">
      {view === "loading" ? (
        <p role="status">Opening…</p>
      ) : view === "error" ? (
        <p role="alert">
          Couldn’t open that copy.{" "}
          <a className="organic-focus underline" href="#/sandbox/prototypes/strata">
            Back to the library
          </a>
        </p>
      ) : view === "library" ? (
        <>
          <div className="flex justify-end">
            <Action onClick={() => setDark(!dark)}>{dark ? "Light mode" : "Dark mode"}</Action>
          </div>
          <Library />
        </>
      ) : (
        <Editor key={view.page.id} initial={view} />
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Trial />);
