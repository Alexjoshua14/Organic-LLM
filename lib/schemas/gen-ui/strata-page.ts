import { z } from "zod";

import { GEN_UI_VERSION } from "./shared";

import { StrataSectionKeySchema, type StrataSectionKey } from "@/lib/schemas/strata";

// A reference carries no document text, owner, route or permission to load a page.
const reference = {
  version: GEN_UI_VERSION,
  pageId: z.uuid(),
  revision: z.number().int().nonnegative(),
  // A new display request can target the same section at the same revision.
  displayRequestId: z.uuid().optional(),
};

export const StrataPageBlockSchema = z.strictObject({
  ...reference,
  type: z.literal("strata-page"),
  view: z.enum(["sources", "refined", "compare", "synthesis", "settings"]),
});

export const StrataSectionBlockSchema = z
  .strictObject({
    ...reference,
    type: z.literal("strata-section"),
    section: StrataSectionKeySchema,
    sourceId: z.uuid().optional(),
  })
  .refine(({ sourceId, section }) => !sourceId || section === "raw_text", {
    message: "A notepad belongs to Sources.",
  });

export type StrataPageBlock = z.infer<typeof StrataPageBlockSchema>;
export type StrataSectionBlock = z.infer<typeof StrataSectionBlockSchema>;
export type StrataBlock = StrataPageBlock | StrataSectionBlock;
export type StrataStartView = StrataPageBlock["view"];

export function isStrataBlockType(type: string): type is StrataBlock["type"] {
  return type === "strata-page" || type === "strata-section";
}

export const STRATA_SECTIONS = {
  raw_text: { label: "Sources", view: "sources" },
  refined_text: { label: "Refined", view: "refined" },
  elaborated: { label: "Synthesis", view: "synthesis" },
  design_instructions: { label: "Structure and style", view: "settings" },
  ai_instructions: { label: "Voice and approach", view: "settings" },
} as const satisfies Record<StrataSectionKey, { label: string; view: StrataStartView }>;

export const STRATA_PAGE_FALLBACK = "This Strata page is available in your private workspace.";
