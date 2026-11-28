import type { ComponentType } from "react";

export type MoleculePreview = {
  id: string;
  title: string;
  Preview: ComponentType;
};

export const moleculePreviews: readonly MoleculePreview[] = [];
