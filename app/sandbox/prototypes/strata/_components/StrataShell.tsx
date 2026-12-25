"use client";

import type { StrataPageWithSections, StrataSourceComposerSettings } from "@/lib/schemas/strata";
import type { StrataSurface } from "@/lib/strata/routes";
import type { StrataPageAssistantSession } from "@/lib/strata/assistant-session";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";

import { StrataShellBottomChrome } from "./strata-shell/StrataShellBottomChrome";
import { StrataShellHeader } from "./strata-shell/StrataShellHeader";
import { StrataShellStatusFooter } from "./strata-shell/StrataShellStatusFooter";
import { StrataSourceTab } from "./strata-shell/StrataSourceTab";
import { useStrataShellController } from "./strata-shell/useStrataShellController";

import { Button } from "@/components/third-party/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/third-party/ui/dialog";
import { needsCondensedDraft } from "@/lib/schemas/strata";
import { PageContentFrame } from "@/components/layout/page-content-frame";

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
  surface,
  onStorageModeChange,
  assistantSession,
  onRegisterComposerPersist,
}: {
  initialData: StrataPageWithSections;
  dbAvailable: boolean;
  initialLocalOnly: boolean;
  surface: StrataSurface;
  onStorageModeChange: (enabled: boolean) => void;
  assistantSession: StrataPageAssistantSession;
  onRegisterComposerPersist: (fn: (patch: Partial<StrataSourceComposerSettings>) => void) => void;
}) {
  const shell = useStrataShellController(initialData, initialLocalOnly);
  const [selectedSource, selectSource] = useState<string>();
  const sourceProps = {
    pageId: shell.page.id,
    selected: selectedSource,
    setSelected: selectSource,
    sections: shell.sections,
    setSections: shell.setSections,
    localOnlyMode: shell.localOnly,
    reduceMotion: shell.reducedMotion,
  };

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
        surface={surface}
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
      {shell.activeTab === "source" && shell.sourceDocLayout === "refined" && (
        <Dialog>
          <DialogTrigger asChild>
            <Button type="button" variant="outline" className="min-h-11 self-start rounded-full">
              Add sources
            </Button>
          </DialogTrigger>
          <DialogContent className="@container flex h-4/5 max-w-3xl flex-col gap-stack-lg overflow-hidden">
            <div className="shrink-0">
              <DialogTitle>Add sources</DialogTitle>
              <DialogDescription>Write a note or import material for this page.</DialogDescription>
            </div>
            <StrataSourceTab {...sourceProps} sourceDocLayout="raw" />
          </DialogContent>
        </Dialog>
      )}
      <div className="flex min-h-64 min-w-0 flex-1 flex-col">
        {shell.activeTab === "source" ? (
          <StrataSourceTab
            key={shell.sourceDocLayout === "refined" ? "reader" : "editor"}
            {...sourceProps}
            sourceDocLayout={shell.sourceDocLayout}
          />
        ) : shell.activeTab === "synthesis" ? (
          <StrataSynthesisTab
            key={shell.page.id}
            ownerId={shell.page.owner_id}
            pageId={shell.page.id}
            sections={shell.sections}
            isGenerating={shell.isGenerating}
            onPersistElaboratedJson={shell.persistElaboratedContentJson}
            onOpenSources={() => {
              shell.setSourceDocLayout("raw");
              shell.setActiveTab("source");
            }}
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
