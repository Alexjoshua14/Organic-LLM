"use client";

import type { ReactNode } from "react";
import type { FooterPlacementMap } from "./footer/footer-placement";

import { useCallback, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Collapsible, Popover } from "radix-ui";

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
  inline = false,
  onOpenChange,
}: {
  placement: FooterPlacementMap;
  ready?: boolean;
  contextBudget?: ReactNode;
  /** Keep the controls in document flow when the composer has content beneath it. */
  inline?: boolean;
  /** Called whenever the panel opens or closes, in both the popover and the inline layout. */
  onOpenChange?: (open: boolean) => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const changeOpen = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };
  const [align, setAlign] = useState<"start" | "center">("start");
  const [shell, setShell] = useState<HTMLElement | null>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const available = (id: keyof FooterPlacementMap) => placement[id] !== "hidden";

  // Layout-neutral marker used to find the prompt shell (the panel's anchor) and the CoreInput
  // panel slot (the portal container, which keeps the panel in the shell's stacking context and
  // just before it in paint order).
  const hostRef = useCallback((el: HTMLElement | null) => {
    setShell(el?.closest<HTMLElement>("[data-prompt-input-shell]") ?? null);
    setRoot(
      el
        ?.closest<HTMLElement>("[data-core-input-root]")
        ?.querySelector<HTMLElement>("[data-core-input-panel-slot]") ?? null
    );
  }, []);
  const anchorRef = useMemo(() => ({ current: shell }), [shell]);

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
  const trigger = (
    <ComposerActionButton
      wrapTrigger={inline ? Collapsible.Trigger : Popover.Trigger}
      aria-label="Composer options"
      className="size-9 min-w-9 p-0"
      disabled={!ready}
      title="Model, tools, and composer settings"
    >
      <ComposerOptionsIcon open={open} />
    </ComposerActionButton>
  );

  if (inline) {
    return (
      <Collapsible.Root className="contents" open={open} onOpenChange={changeOpen}>
        <span ref={hostRef} className="contents" />
        {trigger}
        {root &&
          createPortal(
            <Collapsible.Content
              aria-label="Composer settings"
              role="region"
              data-core-input-options-panel=""
              className={cn(
                homeComposerGlassSurface,
                "mt-stack-sm flex min-w-0 flex-col gap-stack-md rounded-xl p-inset-md"
              )}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || event.defaultPrevented) return;
                event.stopPropagation();
                changeOpen(false);
                shell?.querySelector<HTMLButtonElement>('[aria-label="Composer options"]')?.focus();
              }}
            >
              {fields}
            </Collapsible.Content>,
            root
          )}
      </Collapsible.Root>
    );
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (next) setAlign(panelAlign());
        changeOpen(next);
      }}
    >
      <span ref={hostRef} className="contents" />
      {shell ? <Popover.Anchor virtualRef={anchorRef} /> : null}
      {trigger}
      <Popover.Portal container={root}>
        <Popover.Content
          ref={panelRef}
          aria-label="Composer settings"
          align={align}
          side="top"
          sideOffset={-PANEL_OVERLAP_PX}
          collisionPadding={PANEL_COLLISION_PADDING_PX}
          className={cn(homeComposerGlassSurface, "core-input-options-panel")}
          onOpenAutoFocus={(event) => {
            // Opening settings should not immediately open a caption or a nested picker.
            event.preventDefault();
            panelRef.current?.focus();
          }}
          tabIndex={-1}
        >
          {fields}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
