import type { ComponentProps } from "react";

import { Button } from "@/components/third-party/ui/button";
import { Input } from "@/components/third-party/ui/input";
import { Textarea } from "@/components/third-party/ui/textarea";
import { cn } from "@/lib/utils";

export function Action({ className, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button
      type="button"
      variant="outline"
      className={cn("min-h-11 rounded-full", className)}
      {...props}
    />
  );
}

export function Field({ label, ...props }: ComponentProps<typeof Input> & { label: string }) {
  return (
    <label className="block min-w-0 space-y-stack-xs">
      <span className="text-sm text-muted-foreground">{label}</span>
      <Input className="min-h-11 rounded-xl" {...props} />
    </label>
  );
}

export function Note({ label, ...props }: ComponentProps<typeof Textarea> & { label: string }) {
  return (
    <label className="block min-w-0 space-y-stack-xs">
      <span className="text-sm text-muted-foreground">{label}</span>
      <Textarea className="max-h-80 rounded-xl" rows={2} {...props} />
    </label>
  );
}

export const actions = "flex flex-wrap items-center gap-inline-sm";
export const heading = "font-commissioner text-2xl font-light tracking-tight wrap-anywhere";
export const muted = "text-sm leading-relaxed text-muted-foreground wrap-anywhere";
export const panel =
  "min-w-0 space-y-stack-md rounded-2xl border border-border/70 p-inset-md @xl:p-inset-lg";
export const disclosure =
  "organic-focus flex min-h-11 cursor-pointer items-center justify-between gap-inline-sm rounded-lg text-sm font-medium";
