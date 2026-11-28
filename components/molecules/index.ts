import type { ComponentType } from "react";

import { FlipboardContainer } from "./flipboard/flipboardContainer";

export type MoleculePreview = {
  id: string;
  title: string;
  Preview: ComponentType;
};

export const moleculePreviews: readonly MoleculePreview[] = [
  { id: "flipboard", title: "Flipboard", Preview: FlipboardContainer },
];
