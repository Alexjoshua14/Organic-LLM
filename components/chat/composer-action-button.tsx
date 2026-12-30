"use client";

import type { ComponentProps, ComponentType, ReactElement } from "react";

import { composerLumenButtonClasses } from "./composer-action-classes";
import { useComposerChipLumen, useComposerChipLumenHostRef } from "./use-composer-chip-lumen";

import { PromptInputButton } from "@/components/third-party/ai-elements/prompt-input";
import { cn } from "@/lib/utils";

export { composerLumenButtonClasses };

type TriggerWrapperProps = {
  asChild?: boolean;
  children: ReactElement;
};

export type ComposerActionButtonProps = ComponentProps<typeof PromptInputButton> & {
  engaged?: boolean;
  /** Gentle lumen opacity breathe while engaged (e.g. mic listening). */
  rimPulse?: boolean;
  /** Wrap the button for Radix triggers (DropdownMenuTrigger, etc.). */
  wrapTrigger?: ComponentType<TriggerWrapperProps>;
};

export function ComposerActionButton({
  engaged = false,
  rimPulse = false,
  wrapTrigger: WrapTrigger,
  className,
  children,
  ...props
}: ComposerActionButtonProps) {
  const hostRef = useComposerChipLumenHostRef();

  useComposerChipLumen(hostRef);

  const button = (
    <PromptInputButton
      aria-pressed={engaged || undefined}
      size="icon-sm"
      variant="ghost"
      className={composerLumenButtonClasses(engaged, className)}
      {...props}
    >
      {children}
    </PromptInputButton>
  );

  const control = WrapTrigger ? <WrapTrigger asChild>{button}</WrapTrigger> : button;

  return (
    <span ref={hostRef} className="composer-tool-chip-host inline-flex shrink-0 overflow-visible">
      <span className="composer-tool-chip-stage relative inline-flex shrink-0">
        <span
          aria-hidden
          className={cn(
            "lumen-rim-backlight",
            engaged ? "lumen-rim-backlight--on" : "lumen-rim-backlight--hover",
            rimPulse && engaged && "lumen-rim-backlight--pulse"
          )}
        />
        {control}
      </span>
    </span>
  );
}
