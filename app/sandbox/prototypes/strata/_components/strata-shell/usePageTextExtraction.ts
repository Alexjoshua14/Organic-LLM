"use client";

import type { Dispatch, SetStateAction } from "react";
import type { StrataPageWithSections, StrataTextSourceNode } from "@/lib/schemas/strata";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { extractPage } from "@/lib/strata/client-imports";
import { addPageText, readSources, type PageTextResult } from "@/lib/strata/editor-sources";
import { assertSafePublicHttpsUrl } from "@/lib/strata/safe-url";

export type PageTextState =
  | { name: "busy" }
  | { name: "failed"; error: string }
  | { name: "done"; summary: string };

type Sections = StrataPageWithSections["sections"];

/**
 * Gets the text of web sources, several at once if need be. It belongs to the page, not to the open
 * source, so reading another source or view meanwhile doesn't stop it.
 */
export function usePageTextExtraction(
  pageId: string,
  setSections: Dispatch<SetStateAction<Sections>>
) {
  const [states, setStates] = useState<Record<string, PageTextState>>({});
  const running = useRef(new Map<string, AbortController>());
  /** Sources keeps its own copy of the list, so while it is open the text goes in through it. */
  const sourcesView = useRef<{
    openId?: string;
    addText: (id: string, text: string) => PageTextResult;
  } | null>(null);

  useEffect(() => {
    const requests = running.current;

    return () => {
      for (const request of requests.values()) request.abort();
      requests.clear();
    };
  }, []);

  const cancel = useCallback((id: string) => {
    running.current.get(id)?.abort();
    running.current.delete(id);
  }, []);

  const start = useCallback(
    async ({ id, title, meta }: StrataTextSourceNode) => {
      const url = meta?.url && assertSafePublicHttpsUrl(meta.url);

      if (!url || !url.ok || running.current.has(id)) return;
      const controller = new AbortController();
      const set = (state: PageTextState) => setStates((prev) => ({ ...prev, [id]: state }));

      running.current.set(id, controller);
      set({ name: "busy" });
      try {
        const { node, truncated } = await extractPage(pageId, url.href, controller.signal);

        if (controller.signal.aborted) return;
        let result: PageTextResult = null;

        if (sourcesView.current) result = sourcesView.current.addText(id, node.body);
        else
          // The document store applies this before returning.
          setSections((prev) => {
            result = addPageText(prev.raw_text, readSources(prev.raw_text), id, node.body);

            return result && "raw" in result ? { ...prev, raw_text: result.raw } : prev;
          });
        const added = result as PageTextResult;

        if (!added) return;
        if ("error" in added) throw new Error(added.error);
        set({
          name: "done",
          summary:
            truncated || added.cut
              ? `Text extracted, first ${added.length.toLocaleString()} characters only`
              : "Text extracted",
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        set({
          name: "failed",
          error: error instanceof Error ? error.message : "Couldn’t extract text. Try again.",
        });
        if (sourcesView.current?.openId !== id)
          toast.error(`Couldn’t extract text for “${title || "Untitled source"}”.`);
      } finally {
        if (running.current.get(id) === controller) running.current.delete(id);
      }
    },
    [pageId, setSections]
  );

  return useMemo(() => ({ states, start, cancel, sourcesView }), [states, start, cancel]);
}

export type PageTextExtraction = ReturnType<typeof usePageTextExtraction>;
