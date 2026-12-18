"use client";

import type { StrataPageWithSections } from "@/lib/schemas/strata";

import { useState } from "react";
import Link from "next/link";

import { StrataContour } from "./StrataContour";
import { StrataReader } from "./strata-shell/StrataReader";

import { PageContentFrame, PageNavBack } from "@/components/layout/page-content-frame";
import { Button } from "@/components/third-party/ui/button";
import { strataHref, type StrataSurface } from "@/lib/strata/routes";

const views = [
  { key: "raw_text", label: "Sources" },
  { key: "refined_text", label: "Refined draft" },
  { key: "elaborated", label: "Synthesis" },
] as const;

export function StrataReadOnlyPage({
  initialData,
  dbAvailable,
  surface = "standalone",
}: {
  initialData: StrataPageWithSections;
  dbAvailable: boolean;
  surface?: StrataSurface;
}) {
  const [view, setView] = useState<(typeof views)[number]>(views[0]);
  const other = surface === "stage" ? "standalone" : "stage";

  return (
    <PageContentFrame className="flex min-h-0 flex-1 flex-col gap-stack-md">
      <PageNavBack href={strataHref(surface)}>← Strata</PageNavBack>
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
                  {item.label}
                </Button>
              ))}
            </nav>
            <Link
              prefetch={false}
              href={strataHref(other, initialData.page.id)}
              className="organic-focus rounded-md px-inset-sm py-inset-xs text-sm"
            >
              {other === "stage" ? "Open in Stage" : "Open standalone"}
            </Link>
          </div>
          <StrataReader
            label={view.label}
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
