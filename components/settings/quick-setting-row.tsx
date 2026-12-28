"use client";

import { useId, useRef, type ReactNode } from "react";
import { Popover } from "radix-ui";

import { useCaptionTip } from "./caption-tip-scope";

import { glass } from "@/components/design-system/primitives";
import { cn } from "@/lib/utils";

type QuickSettingRowProps = {
  label: string;
  caption: string;
  icon?: ReactNode;
  children: ReactNode;
};

export function QuickSettingRow({ label, caption, icon, children }: QuickSettingRowProps) {
  const tip = useCaptionTip(`quick-setting:${label}`);
  const captionDomId = useId();
  const pointerActivation = useRef(false);

  return (
    <section className="flex min-h-11 items-center justify-between gap-inline-md">
      <Popover.Root
        open={tip.open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) tip.close();
        }}
      >
        <h3 className="min-w-0 text-sm font-medium text-foreground">
          <Popover.Trigger asChild>
            <button
              aria-controls={tip.open ? captionDomId : undefined}
              aria-describedby={tip.open ? captionDomId : undefined}
              aria-label={`About ${label}`}
              className="flex min-h-11 items-center gap-inline-sm rounded-sm text-left leading-snug outline-none organic-focus"
              type="button"
              onBlur={() => {
                pointerActivation.current = false;
                tip.blur();
              }}
              onClick={(event) => {
                event.preventDefault();
                pointerActivation.current = false;
                tip.cancelPending();
                if (tip.open && tip.reason === "pin") {
                  tip.close();
                } else {
                  tip.openNow("pin");
                }
              }}
              onFocus={() => {
                if (pointerActivation.current) return;
                tip.openNow("focus");
              }}
              onPointerDown={() => {
                pointerActivation.current = true;
              }}
              onPointerEnter={(event) => {
                if (event.pointerType === "touch") return;
                tip.pointerEnter();
              }}
              onPointerLeave={tip.pointerLeave}
            >
              {icon}
              {label}
            </button>
          </Popover.Trigger>
        </h3>
        <Popover.Portal>
          <Popover.Content
            align="start"
            aria-label={`About ${label}`}
            className={cn(
              glass({ opaque: true }),
              "z-[230] w-64 max-w-[var(--radix-popover-content-available-width)] rounded-lg px-inset-md py-inset-sm text-xs leading-relaxed text-muted-foreground shadow-lg outline-none"
            )}
            collisionPadding={12}
            id={captionDomId}
            role="dialog"
            side="bottom"
            sideOffset={4}
            onCloseAutoFocus={(event) => event.preventDefault()}
            onOpenAutoFocus={(event) => event.preventDefault()}
            onPointerEnter={tip.hold}
            onPointerLeave={tip.pointerLeave}
          >
            {caption}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <div className="flex min-h-11 shrink-0 items-center">{children}</div>
    </section>
  );
}
