"use client";

import type { StrataPageWithSections } from "@/lib/schemas/strata";

import { useState } from "react";

import { StrataContour } from "./StrataContour";
import { StrataReader } from "./strata-shell/StrataReader";
import { useStrataEmbed } from "./strata-shell/strata-embed";

import { PageContentFrame, PageNavBack } from "@/components/layout/page-content-frame";
import { Button } from "@/components/third-party/ui/button";

const views = [
  { key: "raw_text", label: "Sources" },
  { key: "refined_text", label: "Refined draft" },
  { key: "elaborated", label: "Synthesis" },
] as const;

export function StrataReadOnlyPage({
  initialData,
  dbAvailable,
}: {
  initialData: StrataPageWithSections;
  dbAvailable: boolean;
}) {
  const embed = useStrataEmbed();
  const [view, setView] = useState<(typeof views)[number]>(
    embed?.view === "refined" ? views[1] : embed?.view === "synthesis" ? views[2] : views[0]
  );

  return (
    <PageContentFrame
      clearNavChrome={!embed}
      className="flex min-h-0 flex-1 flex-col gap-stack-md overflow-y-auto"
    >
      {!embed && <PageNavBack href="/sandbox/prototypes/strata">← Strata</PageNavBack>}
      {dbAvailable ? (
        <>
          <div className="flex items-start justify-between gap-inline-md">
            <h1 className="break-words font-commissioner text-3xl font-medium tracking-tight">
              {initialData.page.title}
            </h1>
            <StrataContour seed={initialData.page.id} className="w-24 shrink-0 sm:w-32" />
          </div>
          <p role="status" className="text-sm text-muted-foreground">
            Read-only preview. Showing the synced text last saved to the page. Device drafts and
            live notepad updates are paused.
          </p>
          <div className="flex flex-wrap items-center gap-inline-sm">
            <nav aria-label="Strata views" className="flex flex-wrap gap-inline-xs">
              {views.map((item) => (
                <Button
                  key={item.key}
                  variant={view.key === item.key ? "default" : "outline"}
                  className="min-h-11 rounded-full"
                  aria-pressed={view.key === item.key}
                  onClick={() => setView(item)}
                >
                  {embed && item.key === "refined_text" ? "Refined" : item.label}
                </Button>
              ))}
            </nav>
          </div>
          <StrataReader
            label={embed && view.key === "refined_text" ? "Refined" : view.label}
            hideLabel={!!embed}
            markdown={initialData.sections[view.key].content}
            empty="There is no saved text in this view."
          />
        </>
      ) : (
        <p role="status">The synced copy is unavailable in this read-only preview.</p>
      )}
    </PageContentFrame>
  );
}
