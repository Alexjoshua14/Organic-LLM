"use client";

import type { StrataHost } from "./StrataPage";
import type { StrataSectionBlock } from "@/lib/schemas/gen-ui/strata-page";

import { useEffect, useState } from "react";

import { openStageStrataPage } from "@/app/sandbox/prototypes/jev-stage/strata-action";
import { StrataReader } from "@/app/sandbox/prototypes/strata/_components/strata-shell/StrataReader";
import { Button } from "@/components/third-party/ui/button";
import { sampleStrataPage } from "@/lib/sandbox/gen-ui-strata-sample";
import { STRATA_SECTIONS } from "@/lib/schemas/gen-ui/strata-page";

type SavedSection = Extract<Awaited<ReturnType<typeof openStageStrataPage>>, { content: string }>;

export default function StrataSectionReader({
  block,
  host,
  onEdit,
}: {
  block: StrataSectionBlock;
  host: StrataHost;
  onEdit?: () => void;
}) {
  const { section, pageId, revision } = block;
  const stage = host.kind === "stage" ? host : undefined;
  const { focused, widgetId, onTitleChange } = stage ?? {};
  const [saved, setSaved] = useState<SavedSection | null>(() => {
    if (host.kind !== "sample") return null;
    const sample = sampleStrataPage();

    return {
      pageId,
      section,
      title: sample.page.title,
      revision,
      content: sample.sections[section].content,
      readOnly: true,
    };
  });
  const [failed, setFailed] = useState(false);
  const loaded = saved?.revision ?? -1;

  useEffect(() => {
    if (!focused || !widgetId || failed || loaded >= revision) return;
    let current = true;

    void openStageStrataPage(widgetId, section)
      .then((result) => {
        if (!current) return;
        if (result?.pageId !== pageId || result.section !== section || result.revision < revision) {
          setSaved(null);
          setFailed(true);

          return;
        }
        onTitleChange?.(result.title);
        setSaved(result);
      })
      .catch(() => {
        if (current) setFailed(true);
      });

    return () => {
      current = false;
    };
  }, [focused, widgetId, pageId, section, revision, loaded, failed, onTitleChange]);

  return (
    <div data-strata-reader className="flex h-full min-h-0 min-w-0 flex-col gap-stack-sm">
      {failed && (
        <div className="flex flex-wrap items-center gap-inline-sm p-inset-sm" role="alert">
          {saved ? "Couldn’t refresh this section." : "This section couldn’t be opened."}
          <Button variant="outline" className="min-h-11" onClick={() => setFailed(false)}>
            Try again
          </Button>
        </div>
      )}
      {saved ? (
        <StrataReader
          label={STRATA_SECTIONS[section].label}
          markdown={saved.content}
          empty="There’s no saved text in this section yet."
          pageTitle={saved.title}
          onEdit={!saved.readOnly ? onEdit : undefined}
        />
      ) : (
        !failed && (
          <p className="p-inset-md text-muted-foreground" role="status">
            Opening section…
          </p>
        )
      )}
    </div>
  );
}
