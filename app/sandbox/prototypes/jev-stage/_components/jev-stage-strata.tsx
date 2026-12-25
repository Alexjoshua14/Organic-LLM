import Link from "next/link";

import { StrataLibrary } from "../../strata/_components/StrataLibrary";
import { StrataPageClient } from "../../strata/_components/StrataPageClient";
import { loadStrataDocument } from "../../strata/load-workspace";

import { PageContentFrame, PageNavBack } from "@/components/layout/page-content-frame";
import { JEV_STAGE_PATH, STAGE_STRATA_LIBRARY, strataHref } from "@/lib/strata/routes";
import { isStrataPreviewReadOnly } from "@/lib/strata/preview-read-only";

export function JevStageStrataStatus({ loading = false }: { loading?: boolean }) {
  return (
    <PageContentFrame className="space-y-stack-md">
      <PageNavBack href={JEV_STAGE_PATH}>← Back to Stage</PageNavBack>
      {loading ? (
        <p role="status">Opening Strata…</p>
      ) : (
        <>
          <p role="alert" className="text-destructive">
            This Strata page is unavailable.
          </p>
          <Link className="organic-focus text-sm" href={strataHref("stage")}>
            Browse Strata
          </Link>
        </>
      )}
    </PageContentFrame>
  );
}

export async function JevStageStrata({ selection }: { selection: string }) {
  if (selection === STAGE_STRATA_LIBRARY) return <StrataLibrary surface="stage" />;

  const document = await loadStrataDocument(selection);

  if (!document) return <JevStageStrataStatus />;

  return (
    <StrataPageClient
      key={selection}
      {...document}
      surface="stage"
      readOnly={isStrataPreviewReadOnly()}
    />
  );
}
