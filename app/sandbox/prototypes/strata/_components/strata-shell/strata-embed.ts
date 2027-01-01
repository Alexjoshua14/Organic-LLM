"use client";

import type { StrataStartView } from "@/lib/schemas/gen-ui/strata-page";
import type { StrataPageWithSections, StrataSectionKey } from "@/lib/schemas/strata";

import { createContext, useContext } from "react";

export type StrataEmbed =
  | { kind: "sample"; view: StrataStartView }
  | {
      kind: "stage";
      view: StrataStartView;
      displayRequestId?: string;
      active: boolean;
      readSection?: (section: StrataSectionKey) => void;
      retry: () => void;
      onTitleChange?: (title: string) => void;
      previousSynced?: StrataPageWithSections;
      reviewDevice?: boolean;
      /** The mounted editor decides when a later snapshot can replace its working copy. */
      update?: { revision: number; open: (previousSynced?: StrataPageWithSections) => void };
    };

export const StrataEmbedContext = createContext<StrataEmbed | null>(null);
export const useStrataEmbed = () => useContext(StrataEmbedContext);
