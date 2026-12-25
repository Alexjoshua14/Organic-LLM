"use client";

import type { ReactNode } from "react";
import type { FooterPlacementMap } from "./footer/footer-placement";

import { useCallback, useMemo, useRef, useState } from "react";
import { Popover } from "radix-ui";

import { ComposerActionButton } from "../composer-action-button";

import { ComposerContextEffortSlider } from "./controls/context-effort-slider";
import { ComposerModelEffortSelect } from "./controls/model-effort-select";
import { ComposerPreviewChip } from "./controls/preview-chip";
import { ComposerSpeechChip } from "./controls/speech-chip";
import { ComposerToolToggleGroup } from "./controls/tool-toggle-group";
import { ComposerOptionsIcon } from "./options-icon";
import { PANEL_COLLISION_PADDING_PX, PANEL_OVERLAP_PX, panelAlign } from "./panel-placement";

import { homeComposerGlassSurface } from "@/components/design-system/primitives";
import { ComposerPersonaChip } from "@/components/personas/persona-chip";
import { cn } from "@/lib/utils";

/** One options surface for compact CoreInput, including Stage and narrow chat composers. */
export function CoreInputOptions({
  placement,
  ready = true,
  contextBudget,
  presentation = "classic",
  onOpenChange,
}: {
  placement: FooterPlacementMap;
  ready?: boolean;
  contextBudget?: ReactNode;
  /** Next keeps a focused draft in place and marks the settings panel for lessons. */
  presentation?: "classic" | "next";
  onOpenChange?: (open: boolean) => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [align, setAlign] = useState<"start" | "center">("start");
  const [shell, setShell] = useState<HTMLElement | null>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const available = (id: keyof FooterPlacementMap) => placement[id] !== "hidden";

  // Layout-neutral marker used to find the prompt shell (the panel's anchor) and the CoreInput
  // panel slot (the portal container, outside the shell's backdrop filter).
  const hostRef = useCallback((el: HTMLElement | null) => {
    setShell(el?.closest<HTMLElement>("[data-prompt-input-shell]") ?? null);
    setRoot(
      el
        ?.closest<HTMLElement>("[data-core-input-root]")
        ?.querySelector<HTMLElement>("[data-core-input-panel-slot]") ?? null
    );
  }, []);
  const anchorRef = useMemo(() => ({ current: shell }), [shell]);
  const draftFocused = () =>
    presentation === "next" &&
    shell?.querySelector('[contenteditable="true"]:focus, textarea:focus');

  const fields = (
    <>
      {available("modelEffort") || contextBudget ? (
        <div className="core-input-options-model-row">
          {available("modelEffort") ? <ComposerModelEffortSelect /> : null}
          {contextBudget ? <div className="core-input-options-budget">{contextBudget}</div> : null}
        </div>
      ) : null}
      {available("contextEffort") ||
      available("persona") ||
      available("toolToggles") ||
      available("speech") ||
      available("preview") ? (
        <div className="core-input-options-toggle-row">
          {available("contextEffort") ? <ComposerContextEffortSlider /> : null}
          <div className="core-input-options-toggles">
            {available("persona") ? <ComposerPersonaChip /> : null}
            {available("toolToggles") ? <ComposerToolToggleGroup /> : null}
            {available("speech") ? <ComposerSpeechChip /> : null}
            {available("preview") ? <ComposerPreviewChip /> : null}
          </div>
        </div>
      ) : null}
    </>
  );

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (next) setAlign(panelAlign());
        setOpen(next);
        onOpenChange?.(next);
      }}
    >
      <span ref={hostRef} className="contents" />
      {shell ? <Popover.Anchor virtualRef={anchorRef} /> : null}
      <ComposerActionButton
        wrapTrigger={Popover.Trigger}
        aria-label="Composer options"
        className="size-9 min-w-9 p-0"
        disabled={!ready}
        title="Model, tools, and composer settings"
        onMouseDown={(event) => {
          // A pointer can peek at settings without blurring the draft or losing its selection.
          if (event.button === 0 && draftFocused()) event.preventDefault();
        }}
      >
        <ComposerOptionsIcon open={open} />
      </ComposerActionButton>
      <Popover.Portal container={root}>
        <Popover.Content
          ref={panelRef}
          aria-label="Composer settings"
          align={align}
          side="top"
          sideOffset={-PANEL_OVERLAP_PX}
          collisionPadding={PANEL_COLLISION_PADDING_PX}
          data-core-input-options-panel={presentation === "next" ? "" : undefined}
          data-composer-own-tap=""
          className={cn(homeComposerGlassSurface, "core-input-options-panel")}
          onOpenAutoFocus={(event) => {
            // Opening settings should not immediately open a caption or a nested picker.
            event.preventDefault();
            if (!draftFocused()) panelRef.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            // Escape while typing leaves the caret alone. Keyboard users entering the panel
            // still get the popover's normal focus return to the trigger.
            if (draftFocused()) event.preventDefault();
          }}
          tabIndex={-1}
        >
          {fields}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
