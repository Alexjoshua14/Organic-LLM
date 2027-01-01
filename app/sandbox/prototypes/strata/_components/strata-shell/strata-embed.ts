"use client";

import type { StrataStartView } from "@/lib/schemas/gen-ui/strata-page";
import type { StrataPageWithSections, StrataSectionKey } from "@/lib/schemas/strata";

import { createContext, useContext } from "react";

import { glass } from "@/components/design-system/primitives";

export type StrataEmbed =
  | { kind: "sample"; view: StrataStartView }
  | {
      kind: "stage";
      view: StrataStartView;
      displayRequestId?: string;
      active: boolean;
      sourceId?: string;
      readSection?: (section: StrataSectionKey, sourceId?: string) => void;
      retry: () => void;
      onTitleChange?: (title: string) => void;
      previousSynced?: StrataPageWithSections;
      reviewDevice?: boolean;
      /** The mounted editor decides when a later snapshot can replace its working copy. */
      update?: { revision: number; open: (previousSynced?: StrataPageWithSections) => void };
    };

export const StrataEmbedContext = createContext<StrataEmbed | null>(null);
export const useStrataEmbed = () => useContext(StrataEmbedContext);

/** The section piece shares the editor's glass without mounting its document context. */
export function useStrataGlass(sectionPiece = false) {
  const embed = useStrataEmbed();

  return embed || sectionPiece ? glass() : glass({ opaque: true });
}
