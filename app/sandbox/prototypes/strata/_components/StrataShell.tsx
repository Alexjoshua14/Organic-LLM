"use client";

import type { StrataPageWithSections, StrataSourceComposerSettings } from "@/lib/schemas/strata";
import type { StrataPageAssistantSession } from "@/lib/strata/assistant-session";
import type { StrataImportDraft } from "./strata-shell/strata-shell-model";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { toast } from "sonner";

import { StrataShellBottomChrome } from "./strata-shell/StrataShellBottomChrome";
import { StrataShellHeader } from "./strata-shell/StrataShellHeader";
import { StrataShellStatusFooter } from "./strata-shell/StrataShellStatusFooter";
import { StrataSourceTab } from "./strata-shell/StrataSourceTab";
import { usePageTextExtraction } from "./strata-shell/usePageTextExtraction";
import { useStrataShellController } from "./strata-shell/useStrataShellController";
import { useStrataEmbed } from "./strata-shell/strata-embed";

import { Button } from "@/components/third-party/ui/button";
import { needsCondensedDraft } from "@/lib/schemas/strata";
import { parseTextSourcesFromContentJson } from "@/lib/strata/text-sources";
import { PageContentFrame } from "@/components/layout/page-content-frame";
import { cn } from "@/lib/utils";

const loading = () => (
  <p className="m-auto text-sm text-muted-foreground" role="status">
    Opening…
  </p>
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
  const embed = useStrataEmbed();
  const sample = embed?.kind === "sample";
  const update = embed?.kind === "stage" ? embed.update : undefined;
  const onTitleChange = embed?.kind === "stage" ? embed.onTitleChange : undefined;
  const [renaming, setRenaming] = useState(false);
  const [downloaded, setDownloaded] = useState<StrataPageWithSections>();
  const requestedSource = embed?.kind === "stage" ? embed.sourceId : undefined;
  const [selectedSource, selectSource] = useState(requestedSource);
  const visibleSources =
    embed?.kind === "stage" && shell.activeTab === "source" && shell.sourceDocLayout !== "refined"
      ? parseTextSourcesFromContentJson(shell.sections.raw_text.contentJson)
      : [];
  const activeSource = selectedSource
    ? visibleSources.find((source) => source.id === selectedSource)
    : visibleSources[0];
  // Set until Sources has opened an empty source.
  const [adding, setAdding] = useState(false);
  // Outlives the import fields, which unmount in every other view.
  const importDraft = useRef<StrataImportDraft | null>(null);
  // Also outlives the views, so changing view doesn't stop it.
  const extraction = usePageTextExtraction(shell.page.id, shell.setSections);
  const busy =
    shell.isGenerating || Object.values(extraction.states).some((s) => s.name === "busy");
  const { setActiveTab, setSourceDocLayout } = shell;
  const addSources = useCallback(() => {
    setSourceDocLayout("raw");
    setActiveTab("source");
    setAdding(true);
  }, [setActiveTab, setSourceDocLayout]);
  const finishAdding = useCallback(() => setAdding(false), []);

  useEffect(() => {
    if (requestedSource) selectSource(requestedSource);
  }, [requestedSource]);

  useEffect(() => {
    onTitleChange?.(shell.page.title);
  }, [onTitleChange, shell.page.title]);

  // Decide once per incoming revision. A late autosave finishing must never dismiss recovery.
  const checked = useRef<number | null>(null);
  const { queue } = shell;

  useEffect(() => {
    if (!update || checked.current === update.revision) return;
    checked.current = update.revision;
    if (
      !queue.cloudPending &&
      !queue.devicePending &&
      !queue.localOnly &&
      !queue.conflict &&
      !busy &&
      !importDraft.current?.value &&
      !renaming
    )
      update.open(queue.current);
  }, [update, queue, busy, renaming]);

  useEffect(() => {
    onRegisterComposerPersist(shell.applySourceComposerSettingsPatch);
  }, [onRegisterComposerPersist, shell.applySourceComposerSettingsPatch]);

  useEffect(() => {
    onStorageModeChange(shell.localOnly);
  }, [onStorageModeChange, shell.localOnly]);

  return (
    <PageContentFrame
      maxWidth="7xl"
      clearNavChrome={!embed}
      className={cn(
        "@container flex h-full min-h-0 min-w-0 flex-col gap-stack-md overflow-y-auto overscroll-y-contain px-inset-md pb-inset-sm",
        embed ? "gap-stack-sm px-inset-sm" : "sm:gap-stack-lg sm:px-inset-xl sm:pb-inset-lg"
      )}
    >
      <StrataShellHeader
        title={shell.page.title}
        sourceId={activeSource?.id}
        pageId={shell.page.id}
        localOnly={shell.localOnly}
        status={shell.status}
        onSave={shell.flush}
        onRename={shell.rename}
        onRenaming={setRenaming}
      />
      {update && (
        <div className="flex shrink-0 flex-wrap items-center gap-inline-sm rounded-xl bg-muted/50 p-inset-sm text-sm">
          <p role="status">A newer copy was saved. Your edits are still here.</p>
          <Button
            className="min-h-11"
            variant="outline"
            title="Download the current draft as unencrypted JSON"
            onClick={() => {
              shell.download();
              setDownloaded(queue.current);
            }}
          >
            Download current draft
          </Button>
          <Button
            className="min-h-11"
            variant="outline"
            disabled={
              renaming ||
              busy ||
              ((queue.cloudPending || queue.devicePending) && downloaded !== queue.current)
            }
            onClick={() => {
              if (importDraft.current?.value) {
                toast("Finish or clear your source import before switching copies.");

                return;
              }
              update.open();
            }}
          >
            Review saved copy
          </Button>
        </div>
      )}
      {shell.activeTab === "source" && shell.draftStale && (
        <div className="flex shrink-0 flex-wrap items-center gap-inline-md gap-y-stack-xs text-sm">
          <p role="status" className="text-muted-foreground">
            The sources have changed since this draft was generated.
          </p>
          {!sample && shell.state !== "empty" && shell.state !== "long" && (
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
      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col",
          embed ? "min-h-48 overflow-y-auto" : "min-h-64"
        )}
      >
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
      {shell.activeTab !== "settings" &&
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
