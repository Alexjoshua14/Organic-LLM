"use client";

import { useCoreInputControls } from "../core-input-context";

import { ComposerPicker } from "./composer-picker";

import {
  getChatEffortLabel,
  getEffortLevelsForModel,
  modelSupportsEffortControl,
} from "@/lib/schemas/chat-effort";
import { cn } from "@/lib/utils";

export function ComposerEffortSelect() {
  const { model, effort, onEffortChange, useCondensedLayout } = useCoreInputControls();
  const effortLevels = getEffortLevelsForModel(model.id);
  const effortSelectable = modelSupportsEffortControl(model.id);

  return (
    <ComposerPicker
      label={effortSelectable ? "Reasoning effort" : "Reasoning effort unavailable for this model"}
      className={cn(
        "shrink-0 rounded-l-none rounded-r-md",
        // The wrapper owns the fade-out; without this the base
        // `disabled:opacity-50` would snap to half-opacity before it starts.
        "disabled:opacity-100",
        useCondensedLayout ? "max-w-19" : "max-w-24 sm:max-w-28"
      )}
      disabled={!effortSelectable}
      options={effortLevels.map((row) => ({ value: row.id, label: row.name }))}
      title={
        effortSelectable
          ? "Reasoning effort"
          : "This model does not expose a reasoning effort control"
      }
      value={effort}
      onValueChange={onEffortChange}
    >
      <span className="truncate">{getChatEffortLabel(effort)}</span>
    </ComposerPicker>
  );
}
