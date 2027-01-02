"use client";

import type { StrataHost } from "./StrataPage";
import type { StrataPageBlock } from "@/lib/schemas/gen-ui/strata-page";
import type { StrataPageWithSections } from "@/lib/schemas/strata";

import { useEffect, useMemo, useState } from "react";

import { openStageStrataPage } from "@/app/sandbox/prototypes/jev-stage/strata-action";
import { StrataPageClient } from "@/app/sandbox/prototypes/strata/_components/StrataPageClient";
import { StrataEmbedContext } from "@/app/sandbox/prototypes/strata/_components/strata-shell/strata-embed";
import { Button } from "@/components/third-party/ui/button";
import { sampleStrataPage } from "@/lib/sandbox/gen-ui-strata-sample";

type Snapshot = Extract<Awaited<ReturnType<typeof openStageStrataPage>>, { initialData: unknown }>;
type OpenPage = Snapshot & { previousSynced?: StrataPageWithSections; reviewDevice?: boolean };

function Sample({ block }: { block: StrataPageBlock }) {
  const [initialData] = useState(sampleStrataPage);

  return (
    <StrataEmbedContext.Provider value={{ kind: "sample", view: block.view }}>
      <StrataPageClient initialData={initialData} dbAvailable={false} />
    </StrataEmbedContext.Provider>
  );
}

export default function StrataPageEditor({
  block,
  host,
}: {
  block: StrataPageBlock;
  host: StrataHost;
}) {
  return host.kind === "sample" ? <Sample block={block} /> : <LivePage block={block} host={host} />;
}

function LivePage({
  block,
  host,
}: {
  block: StrataPageBlock;
  host: Extract<StrataHost, { kind: "stage" }>;
}) {
  const { widgetId, focused } = host;
  const { pageId, revision, view } = block;
  const [opened, setOpened] = useState<OpenPage>();
  const [newer, setNewer] = useState<Snapshot>();
  const [failed, setFailed] = useState(false);
  const loaded = (newer ?? opened)?.initialData.page.revision ?? -1;

  useEffect(() => {
    if (!focused || failed || loaded >= revision) return;
    let cancelled = false;

    async function load() {
      const result = await openStageStrataPage(widgetId);

      if (cancelled) return;
      const page = result?.initialData?.page;

      if (
        !result?.initialData ||
        page?.id !== pageId ||
        page.revision === undefined ||
        page.revision < revision
      ) {
        // A missing or no longer authorized reference must not leave an editable copy.
        setOpened(undefined);
        setNewer(undefined);
        setFailed(true);

        return;
      }
      if (!opened || result.readOnly || opened.readOnly) {
        setOpened(result);
        setNewer(undefined);
      } else setNewer(result);
    }
    // A connection failure can be retried without losing the current working copy.
    void load().catch(() => {
      if (!cancelled) setFailed(true);
    });

    return () => {
      cancelled = true;
    };
  }, [widgetId, pageId, revision, loaded, opened, focused, failed]);

  const update = useMemo(
    () =>
      newer && {
        revision: newer.initialData.page.revision!,
        open(previousSynced?: StrataPageWithSections) {
          setOpened({ ...newer, previousSynced, reviewDevice: !previousSynced });
          setNewer(undefined);
        },
      },
    [newer]
  );

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      {failed && (
        <div className="flex flex-wrap items-center gap-inline-sm p-inset-sm" role="alert">
          <p>
            {opened
              ? "Couldn’t refresh this page. Your draft is still open."
              : "This page couldn’t be opened."}
          </p>
          <Button variant="outline" className="min-h-11" onClick={() => setFailed(false)}>
            Try again
          </Button>
        </div>
      )}
      {opened ? (
        <StrataEmbedContext.Provider
          value={{
            kind: "stage",
            active: focused,
            view,
            displayRequestId: block.displayRequestId,
            sourceId: host.sourceId,
            readSection: host.readSection,
            previousSynced: opened.previousSynced,
            reviewDevice: opened.reviewDevice,
            onTitleChange: host.onTitleChange,
            retry: () => {
              setOpened(undefined);
              setNewer(undefined);
              setFailed(false);
            },
            update,
          }}
        >
          <StrataPageClient
            key={opened.initialData.page.revision}
            initialData={opened.initialData}
            dbAvailable
            readOnly={opened.readOnly}
          />
        </StrataEmbedContext.Provider>
      ) : (
        !failed && (
          <p role="status" className="p-inset-md text-muted-foreground">
            Opening Strata…
          </p>
        )
      )}
    </div>
  );
}
