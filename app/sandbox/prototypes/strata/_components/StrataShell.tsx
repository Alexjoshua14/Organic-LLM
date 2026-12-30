"use client";

import type { StrataPageWithSections, StrataSourceComposerSettings } from "@/lib/schemas/strata";
import type { StrataPageAssistantSession } from "@/lib/strata/assistant-session";
import type { StrataImportDraft } from "./strata-shell/strata-shell-model";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";

import { useOptionalStrataAgentPanel } from "./StrataWorkspace";
import { StrataShellBottomChrome } from "./strata-shell/StrataShellBottomChrome";
import { StrataShellHeader } from "./strata-shell/StrataShellHeader";
import { StrataShellStatusFooter } from "./strata-shell/StrataShellStatusFooter";
import { StrataSourceTab } from "./strata-shell/StrataSourceTab";
import { usePageTextExtraction } from "./strata-shell/usePageTextExtraction";
import { useStrataShellController } from "./strata-shell/useStrataShellController";

import { Button } from "@/components/third-party/ui/button";
import { needsCondensedDraft } from "@/lib/schemas/strata";
import { PageContentFrame } from "@/components/layout/page-content-frame";

const loading = () => (
  <p className="m-auto text-sm text-muted-foreground" role="status">
    Opening…
  </p>
);
const WorkTab = dynamic(
  () => import("@/components/strata/work/WorkTab").then((module) => module.WorkTab),
  { loading }
);
const StrataSettingsTab = dynamic(
  () => import("./strata-shell/StrataSettingsTab").then((module) => module.StrataSettingsTab),
  { loading }
);
const StrataSynthesisTab = dynamic(
  () => import("./strata-shell/StrataSynthesisTab").then((module) => module.StrataSynthesisTab),
  { loading }
);

export function StrataShell({
  initialData,
  dbAvailable,
  initialLocalOnly,
  onStorageModeChange,
  assistantSession,
  onRegisterComposerPersist,
}: {
  initialData: StrataPageWithSections;
  dbAvailable: boolean;
  initialLocalOnly: boolean;
  onStorageModeChange: (enabled: boolean) => void;
  assistantSession: StrataPageAssistantSession;
  onRegisterComposerPersist: (fn: (patch: Partial<StrataSourceComposerSettings>) => void) => void;
}) {
  const shell = useStrataShellController(initialData, initialLocalOnly);
  const [selectedSource, selectSource] = useState<string>();
  // Set until Sources has opened an empty source.
  const [adding, setAdding] = useState(false);
  // Outlives the import fields, which unmount in every other view.
  const importDraft = useRef<StrataImportDraft | null>(null);
  // Also outlives the views, so changing view doesn't stop it.
  const extraction = usePageTextExtraction(shell.page.id, shell.setSections);
  const { setActiveTab, setSourceDocLayout, page, setSections, flush } = shell;
  const openPage = useOptionalStrataAgentPanel()?.openPage;

  // A capture from the page assistant must use the open editor's queue, including
  // any changes that have not reached the server yet.
  useEffect(() => {
    if (!openPage || !dbAvailable || shell.localOnly) return;
    openPage.current = {
      pageId: page.id,
      ownerId: page.owner_id,
      receive: async (apply) => {
        setSections((sections) => apply({ page, sections }).sections);
        setActiveTab("work");

        return flush();
      },
    };

    return () => {
      openPage.current = null;
    };
  }, [openPage, page, setSections, flush, setActiveTab, dbAvailable, shell.localOnly]);
  const addSources = useCallback(() => {
    setSourceDocLayout("raw");
    setActiveTab("source");
    setAdding(true);
  }, [setActiveTab, setSourceDocLayout]);
  const finishAdding = useCallback(() => setAdding(false), []);

  useEffect(() => {
    onRegisterComposerPersist(shell.applySourceComposerSettingsPatch);
  }, [onRegisterComposerPersist, shell.applySourceComposerSettingsPatch]);

  useEffect(() => {
    onStorageModeChange(shell.localOnly);
  }, [onStorageModeChange, shell.localOnly]);

  return (
    <PageContentFrame
      maxWidth="7xl"
      className="@container flex h-full min-h-0 min-w-0 flex-col gap-stack-md overflow-y-auto overscroll-y-contain px-inset-md pb-inset-sm sm:gap-stack-lg sm:px-inset-xl sm:pb-inset-lg"
    >
      <StrataShellHeader
        title={shell.page.title}
        pageId={shell.page.id}
        localOnly={shell.localOnly}
        status={shell.status}
        onSave={shell.flush}
        onRename={shell.rename}
      />
      {shell.activeTab === "source" && shell.draftStale && (
        <div className="flex shrink-0 flex-wrap items-center gap-inline-md gap-y-stack-xs text-sm">
          <p role="status" className="text-muted-foreground">
            The sources have changed since this draft was generated.
          </p>
          {shell.state !== "empty" && shell.state !== "long" && (
            <Button
              type="button"
              variant="outline"
              className="min-h-11 rounded-full"
              disabled={shell.isGenerating}
              onClick={() => void shell.runGenerate()}
            >
              Refresh draft
            </Button>
          )}
        </div>
      )}
      <div className="flex min-h-64 min-w-0 flex-1 flex-col">
        {shell.activeTab === "source" ? (
          <StrataSourceTab
            pageId={shell.page.id}
            selected={selectedSource}
            setSelected={selectSource}
            sections={shell.sections}
            setSections={shell.setSections}
            sourceDocLayout={shell.sourceDocLayout}
            localOnlyMode={shell.localOnly}
            reduceMotion={shell.reducedMotion}
            adding={adding}
            onAddReady={finishAdding}
            onAddSources={addSources}
            importDraft={importDraft}
            extraction={extraction}
          />
        ) : shell.activeTab === "work" ? (
          <WorkTab
            syncedPageId={dbAvailable && !shell.localOnly ? shell.page.id : undefined}
            sections={shell.sections}
            setSections={shell.setSections}
            onAddSources={addSources}
          />
        ) : shell.activeTab === "synthesis" ? (
          <StrataSynthesisTab
            key={shell.page.id}
            ownerId={shell.page.owner_id}
            pageId={shell.page.id}
            sections={shell.sections}
            isGenerating={shell.isGenerating}
            onPersistElaboratedJson={shell.persistElaboratedContentJson}
            onAddSources={addSources}
            hasSources={shell.state !== "empty"}
            changed={shell.state === "changed"}
          />
        ) : (
          <StrataSettingsTab
            dbAvailable={dbAvailable}
            localOnlyMode={shell.localOnly}
            onLocalOnlyChange={shell.applyLocalOnlyMode}
            sections={shell.sections}
            setSections={shell.setSections}
            assistantSession={assistantSession}
          />
        )}
      </div>
      {shell.activeTab !== "work" &&
        shell.activeTab !== "settings" &&
        shell.state !== "long" &&
        shell.actionStatus.state === "idle" &&
        needsCondensedDraft(shell.sections.raw_text.content) && (
          <p className="text-center text-xs text-muted-foreground">
            Long sources are condensed in the draft. Originals stay in Sources.
          </p>
        )}
      <StrataShellStatusFooter
        actionStatus={shell.actionStatus}
        onDismissStatus={shell.dismissStatus}
      />
      <StrataShellBottomChrome
        activeTab={shell.activeTab}
        setActiveTab={shell.setActiveTab}
        layout={shell.sourceDocLayout}
        setLayout={shell.setSourceDocLayout}
        state={shell.state}
        hasSynthesis={Boolean(shell.sections.elaborated.content.trim())}
        isGenerating={shell.isGenerating}
        onGenerate={shell.runGenerate}
        onStop={shell.stop}
      />
    </PageContentFrame>
  );
}
