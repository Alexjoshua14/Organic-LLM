"use client";

import type { ReactNode } from "react";
import type { FooterPlacementMap } from "./footer/footer-placement";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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

/** The least height that shows a whole row of settings: the row and the panel's own padding. */
function firstRowHeight(panel: HTMLElement | null, trigger: HTMLElement) {
  const row = panel?.firstElementChild;

  const view = panel?.ownerDocument.defaultView;

  if (!panel || !view || !(row instanceof view.HTMLElement)) return trigger.offsetHeight;
  const { paddingTop, paddingBottom } = view.getComputedStyle(panel);

  return row.offsetHeight + (parseFloat(paddingTop) || 0) + (parseFloat(paddingBottom) || 0);
}

/** One options surface for compact CoreInput, including Stage and narrow chat composers. */
export function CoreInputOptions({
  presentation = "classic",
  slashMenuOpen = false,
  placement,
  ready = true,
  contextBudget,
  onOpenChange,
}: {
  /** Next keeps a focused draft in place and marks the settings panel for lessons. */
  presentation?: "classic" | "next";
  /** The slash menu opens in the panel's place, so settings close for it. */
  slashMenuOpen?: boolean;
  placement: FooterPlacementMap;
  ready?: boolean;
  contextBudget?: ReactNode;
  /** Composer lessons follow the panel (its chips are inside it on compact layouts). */
  onOpenChange?: (open: boolean) => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const openRef = useRef(open);
  const [align, setAlign] = useState<"start" | "center">("start");
  const [allowFlip, setAllowFlip] = useState(false);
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

  useLayoutEffect(() => {
    openRef.current = open;
  }, [open]);

  useLayoutEffect(() => {
    const trigger = triggerRef.current;

    if (!open || !shell || !trigger) return;

    // Radix flips before it sizes. Prefer a scrollable panel above the shell while its first
    // row fits there. A page scroll or the soft keyboard can take even that room away; the panel
    // then goes below, if there is more room there.
    const viewport = window.visualViewport;
    const measure = () => {
      const { top, bottom } = shell.getBoundingClientRect();
      const viewportTop = viewport?.offsetTop ?? 0;
      const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
      const clearance = PANEL_COLLISION_PADDING_PX - PANEL_OVERLAP_PX;
      const above = top - viewportTop - clearance;
      const below = viewportBottom - bottom - clearance;

      setAllowFlip(above < firstRowHeight(panelRef.current, trigger) && below > above);
    };
    const resize = () => {
      setAlign(panelAlign());
      measure();
    };
    const controller = new AbortController();
    const { signal } = controller;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);

    resize();
    observer?.observe(shell);
    window.addEventListener("resize", resize, { signal });
    window.addEventListener(
      "scroll",
      (event) => {
        if (event.target instanceof Node && event.target.contains(shell)) measure();
      },
      { capture: true, signal }
    );
    viewport?.addEventListener("resize", measure, { signal });
    viewport?.addEventListener("scroll", measure, { signal });

    return () => {
      controller.abort();
      observer?.disconnect();
    };
  }, [open, shell]);

  useEffect(() => {
    if (!open || !slashMenuOpen) return;
    setOpen(false);
    onOpenChange?.(false);
  }, [open, slashMenuOpen, onOpenChange]);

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
        setOpen(next);
        onOpenChange?.(next);
      }}
    >
      <span ref={hostRef} className="contents" />
      {shell ? <Popover.Anchor virtualRef={anchorRef} /> : null}
      <ComposerActionButton
        ref={triggerRef}
        wrapTrigger={Popover.Trigger}
        aria-label="Composer options"
        className="size-9 min-w-9 p-0 aria-expanded:text-foreground dark:aria-expanded:text-foreground"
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
          avoidCollisions={presentation === "classic" || allowFlip}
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
            // Radix returns focus on a timer; by then the panel may be open again and own it.
            if (draftFocused() || openRef.current) event.preventDefault();
          }}
          tabIndex={-1}
        >
          {fields}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
