"use client";

import { cn } from "@/lib/utils";

/**
 * A title that wraps, so a long page title stays readable, but is still one line of text. A text
 * field glows on focus. outline-hidden keeps the forced-colors outline.
 */
export function StrataTitleField({
  label,
  placeholder,
  value,
  onChange,
  className,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (title: string) => void;
  className?: string;
}) {
  return (
    <textarea
      data-strata-title
      aria-label={label}
      placeholder={placeholder}
      rows={1}
      maxLength={512}
      value={value}
      onChange={(event) => onChange(event.target.value.replace(/\s*\n\s*/g, " "))}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault();
      }}
      className={cn(
        "organic-lumen-field field-sizing-content min-h-11 resize-none rounded-lg bg-transparent py-inset-sm text-xl font-medium tracking-tight placeholder:text-muted-foreground focus-visible:outline-hidden",
        className
      )}
    />
  );
}
