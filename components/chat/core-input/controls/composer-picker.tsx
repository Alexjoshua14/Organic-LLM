"use client";

import type { ComponentProps, ReactNode } from "react";

import { useEffect, useRef, useState } from "react";

import { PANEL_COLLISION_PADDING_PX } from "../panel-placement";

import { composerSelectSegmentClasses } from "./select-segment";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/third-party/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type ComposerPickerOption = { value: string; label: string; content?: ReactNode };

/**
 * One half of the model + effort control: a trigger that opens a single-choice menu.
 *
 * A non-modal menu rather than a Radix `Select`, for speed. `Select` is always modal: opening it
 * locks page scroll, hides the rest of the page from assistive tech, and traps focus, and it
 * renders every option even while closed. In the composer that work landed between the press and
 * the list appearing (tests/e2e/core-input-selector-latency.spec.ts). The menu keeps arrow keys,
 * typeahead, Escape and focus return, and announces the choice as a radio group.
 */
export function ComposerPicker({
  label,
  title,
  value,
  options,
  onValueChange,
  disabled,
  className,
  children,
  ...triggerProps
}: {
  /** Names the control; the trigger announces it with the current choice ("Model: Auto"). */
  label: string;
  title?: string;
  value: string;
  options: readonly ComposerPickerOption[];
  onValueChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
  /** The trigger's face: the current choice. */
  children: ReactNode;
} & Omit<ComponentProps<"button">, "children" | "value" | "onChange">) {
  const selected = options.find((option) => option.value === value);
  const [open, setOpen] = useState(false);
  const touchPress = useRef(false);
  const contentRef = useRef<HTMLDivElement>(null);

  // Open on the current choice, as the Select did, not on the first option. The menu has moved
  // focus by the next frame; this moves it on to the checked item.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() =>
      contentRef.current
        ?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]')
        ?.focus()
    );

    return () => cancelAnimationFrame(frame);
  }, [open]);

  return (
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          type="button"
          aria-label={selected && !disabled ? `${label}: ${selected.label}` : label}
          title={title}
          className={cn(
            // Hover and open answer through Lumen (organic-lumen-interactive), not a fill.
            "organic-focus organic-lumen-interactive inline-flex cursor-pointer items-center rounded-md bg-transparent font-medium text-muted-foreground outline-none transition-colors",
            "hover:text-foreground data-[state=open]:text-foreground",
            "disabled:cursor-not-allowed disabled:opacity-50",
            composerSelectSegmentClasses,
            className
          )}
          {...triggerProps}
          // A menu opens on pointer down. A finger that lands here may be starting a scroll, so
          // touch and pen open on the tap instead, as the Select did.
          onPointerDown={(event) => {
            touchPress.current = event.pointerType !== "mouse";
            if (touchPress.current) event.preventDefault();
          }}
          onClick={() => {
            if (touchPress.current && !disabled) setOpen((current) => !current);
            touchPress.current = false;
          }}
        >
          <span className="flex min-w-0 items-center truncate">{children}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        ref={contentRef}
        align="start"
        className="motion-reduce:animate-none"
        collisionPadding={PANEL_COLLISION_PADDING_PX}
      >
        <DropdownMenuRadioGroup value={value} onValueChange={onValueChange}>
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.value} textValue={option.label} value={option.value}>
              {option.content ?? option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
