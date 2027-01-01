"use client";

import type { Dispatch, SetStateAction } from "react";
import type { StrataPageWithSections } from "@/lib/schemas/strata";
import type { StrataPageAssistantSession } from "@/lib/strata/assistant-session";

import { CloudOff } from "lucide-react";
import { useId } from "react";

import { SectionCard } from "../SectionCard";

import { StrataSourceComposerOptions } from "./StrataSourceComposerOptions";
import { getSectionLabels } from "./strata-shell-model";
import { useStrataEmbed } from "./strata-embed";

import { Textarea } from "@/components/third-party/ui/textarea";
import { Switch } from "@/components/design-system/switch";
import { glass } from "@/components/design-system/primitives";
import { cn } from "@/lib/utils";

export function StrataSettingsTab({
  localOnlyMode,
  dbAvailable,
  onLocalOnlyChange,
  sections,
  setSections,
  assistantSession,
}: {
  localOnlyMode: boolean;
  dbAvailable: boolean;
  onLocalOnlyChange: (enabled: boolean) => void;
  sections: StrataPageWithSections["sections"];
  setSections: Dispatch<SetStateAction<StrataPageWithSections["sections"]>>;
  assistantSession: StrataPageAssistantSession;
}) {
  const labels = getSectionLabels();
  const storage = useId();
  const device = useId();
  const sample = useStrataEmbed()?.kind === "sample";

  return (
    <div className="min-h-0 space-y-stack-lg overflow-y-auto overscroll-y-contain pb-inset-lg">
      {!sample && (
        <div
          className={cn(
            glass({ opaque: true }),
            "flex items-start gap-inline-md rounded-2xl p-inset-lg sm:p-inset-xl"
          )}
        >
          <CloudOff aria-hidden className="mt-stack-xs size-5 shrink-0 text-muted-foreground" />
          <label className="flex min-w-0 flex-1 flex-col gap-stack-xs" htmlFor={device}>
            <span className="font-medium">Save on this device only</span>
            <span
              className="max-w-prose text-sm leading-relaxed text-muted-foreground"
              id={storage}
            >
              {dbAvailable
                ? "Pausing sync keeps the existing cloud copy. Resuming sync uploads your device edits."
                : "Cloud sync is unavailable for this page."}{" "}
              Generation and narration still send text for processing. Web imports and the assistant
              need sync.
            </span>
          </label>
          <Switch
            id={device}
            aria-label="Save on this device only"
            aria-describedby={storage}
            isDisabled={!dbAvailable}
            isSelected={localOnlyMode}
            onValueChange={onLocalOnlyChange}
          />
        </div>
      )}
      {!localOnlyMode && <StrataSourceComposerOptions assistantSession={assistantSession} />}
      <div className="grid gap-inline-lg @3xl:grid-cols-2">
        {(["design_instructions", "ai_instructions"] as const).map((key) => (
          <SectionCard key={key} {...labels[key]}>
            <Textarea
              data-dim-background="full"
              aria-label={labels[key].title}
              className="min-h-60 flex-1 resize-y rounded-xl bg-muted/20 p-inset-md leading-relaxed"
              value={sections[key].content}
              onChange={(event) => {
                const content = event.target.value;

                setSections((prev) => ({ ...prev, [key]: { ...prev[key], content } }));
              }}
            />
          </SectionCard>
        ))}
      </div>
    </div>
  );
}
