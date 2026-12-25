export const JEV_STAGE_PATH = "/sandbox/prototypes/jev-stage";
export const STRATA_PATH = "/sandbox/prototypes/strata";
export const STAGE_STRATA_LIBRARY = "library";

export type StrataSurface = "standalone" | "stage";

export function strataHref(surface: StrataSurface, pageId?: string) {
  if (surface === "stage") {
    const query = new URLSearchParams({ strata: pageId ?? STAGE_STRATA_LIBRARY });

    return `${JEV_STAGE_PATH}?${query}`;
  }

  return pageId ? `${STRATA_PATH}/${encodeURIComponent(pageId)}` : STRATA_PATH;
}
