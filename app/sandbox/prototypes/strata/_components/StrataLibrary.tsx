import { loadStrataLibrary } from "../load-workspace";

import { StrataAssistantPanel } from "./StrataAssistantPanel";
import { StrataBrowser } from "./StrataBrowser";
import { StrataAssistantOpenHint, StrataWorkspace } from "./StrataWorkspace";

import { PageContentFrame, PageNavBack } from "@/components/layout/page-content-frame";
import { isStrataPreviewReadOnly } from "@/lib/strata/preview-read-only";

export async function StrataLibrary() {
  const library = await loadStrataLibrary();
  const readOnly = isStrataPreviewReadOnly();

  return (
    <StrataWorkspace
      enabled={!readOnly && "pages" in library && library.dbAvailable}
      agentPanelTitle="Strata hub"
      agentPanel={<StrataAssistantPanel experience="strata_hub" />}
    >
      <div className="relative z-10 flex h-full min-h-0 w-full min-w-0 flex-col overflow-x-hidden overflow-y-auto overscroll-y-contain">
        <PageContentFrame
          maxWidth="6xl"
          className="@container flex w-full min-w-0 flex-col px-inset-lg pb-0 sm:px-inset-xl"
        >
          <PageNavBack href="/sandbox/prototypes" trailing={<StrataAssistantOpenHint />}>
            ← Prototypes
          </PageNavBack>
          {"pages" in library ? (
            <StrataBrowser
              dbAvailable={library.dbAvailable}
              ownerId={library.ownerId}
              pages={library.pages}
              readOnly={readOnly}
            />
          ) : (
            <p className="text-destructive" role="alert">
              {library.error}
            </p>
          )}
        </PageContentFrame>
      </div>
    </StrataWorkspace>
  );
}
