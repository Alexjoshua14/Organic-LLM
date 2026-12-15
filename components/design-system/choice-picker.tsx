"use client";

import type { ReactNode } from "react";

import { ChevronDown } from "lucide-react";

import { glass } from "@/components/design-system/primitives";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/third-party/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type ChoicePickerOption = {
  value: string;
  label: string;
  /** Optional non-interactive display, e.g. keycaps. The plain label is used for typeahead. */
  labelContent?: ReactNode;
  description?: string;
  disabled?: boolean;
};

export type ChoicePickerGroup = {
  label: string;
  options: readonly ChoicePickerOption[];
};

export type ChoicePickerProps = {
  label: string;
  /** Keep the label for assistive tech only, when the heading above already names the choice. */
  hideLabel?: boolean;
  value: string;
  onValueChange: (value: string) => void;
  className?: string;
  disabled?: boolean;
} & (
  | { options: readonly ChoicePickerOption[]; groups?: never }
  | { groups: readonly ChoicePickerGroup[]; options?: never }
);

/** Single-choice navigation, composed from Organic glass and the shared menu keyboard behavior. */
export function ChoicePicker({
  label,
  hideLabel = false,
  value,
  onValueChange,
  className,
  disabled,
  options,
  groups,
}: ChoicePickerProps) {
  const choices = groups?.flatMap((group) => group.options) ?? options ?? [];
  const selected = choices.find((option) => option.value === value);

  function renderOption(option: ChoicePickerOption) {
    return (
      <DropdownMenuRadioItem
        key={option.value}
        value={option.value}
        disabled={option.disabled}
        textValue={option.label}
        className={cn(
          "min-h-11 items-center rounded-lg py-inset-sm pl-8 pr-inset-md text-foreground",
          "data-[state=checked]:font-medium data-[highlighted]:text-foreground",
          "data-[disabled]:cursor-not-allowed"
        )}
      >
        <span className="min-w-0 space-y-stack-xs">
          <span className="block text-sm leading-5">{option.labelContent ?? option.label}</span>
          {option.description ? (
            <span className="block text-xs font-normal leading-relaxed text-foreground/80">
              {option.description}
            </span>
          ) : null}
        </span>
      </DropdownMenuRadioItem>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`${label}: ${selected?.label ?? "Choose"}`}
          disabled={disabled || choices.length === 0}
          className={cn(
            "organic-focus organic-lumen-interactive inline-flex min-h-11 min-w-0 max-w-full items-center gap-inline-md rounded-xl border border-border/60 bg-background px-inset-md py-inset-sm text-left text-foreground",
            "data-[state=open]:border-foreground/30",
            "disabled:cursor-not-allowed disabled:text-muted-foreground",
            className
          )}
        >
          <span className="min-w-0 flex-1">
            {hideLabel ? null : (
              <span className="block text-2xs leading-4 text-muted-foreground">{label}</span>
            )}
            <span className="block truncate text-sm font-medium leading-5">
              {selected?.labelContent ?? selected?.label ?? "Choose"}
            </span>
          </span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={8}
        collisionPadding={12}
        aria-label={label}
        className={cn(
          glass({ opaque: true }),
          "z-[230] w-80 max-w-[min(24rem,var(--radix-dropdown-menu-content-available-width))] min-w-0 rounded-2xl p-2 text-foreground shadow-lg outline-none",
          "max-h-[min(28rem,var(--radix-dropdown-menu-content-available-height))] overscroll-contain motion-reduce:animate-none"
        )}
      >
        <DropdownMenuRadioGroup value={value} onValueChange={onValueChange} aria-label={label}>
          {groups
            ? groups.map((group, index) => (
                <DropdownMenuGroup key={group.label}>
                  {index > 0 ? <DropdownMenuSeparator className="mx-2 my-2 bg-border/50" /> : null}
                  <DropdownMenuLabel className="px-3 pb-1 pt-2 text-2xs font-medium uppercase tracking-wide text-muted-foreground">
                    {group.label}
                  </DropdownMenuLabel>
                  {group.options.map(renderOption)}
                </DropdownMenuGroup>
              ))
            : options?.map(renderOption)}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
