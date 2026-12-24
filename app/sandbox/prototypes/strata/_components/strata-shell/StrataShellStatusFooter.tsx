"use client";

import type { ActionStatusState } from "./strata-shell-model";

import { X } from "lucide-react";

import { ChatThinking } from "@/components/chat/chat-loading";
import { Button } from "@/components/third-party/ui/button";
import { cn } from "@/lib/utils";

export function StrataShellStatusFooter({
  actionStatus,
  onDismissStatus,
}: {
  actionStatus: { state: ActionStatusState; text: string };
  onDismissStatus: () => void;
}) {
  const { state, text } = actionStatus;
  const failed = state === "error";

  return (
    <>
      {/* Mounted before the first status, so screen readers announce it. Errors use the alert. */}
      <p role="status" className="sr-only">
        {failed ? "" : text}
      </p>
      {state !== "idle" && (
        // An opaque surface keeps the contrast the same over any part of the backdrop.
        <div className="flex min-h-11 w-fit min-w-0 max-w-full shrink-0 items-center gap-inline-sm self-center rounded-3xl border border-border/50 bg-background px-inset-lg text-sm font-medium text-foreground">
          {state === "loading" ? (
            <div aria-hidden className="min-w-0">
              <ChatThinking className="processing-text-burn--readable" text={text} />
            </div>
          ) : (
            <>
              <span
                aria-hidden={!failed}
                role={failed ? "alert" : undefined}
                className={cn("min-w-0 break-words", failed && "text-destructive")}
              >
                {text}
              </span>
              <Button
                variant="ghost"
                className="size-9 rounded-full"
                type="button"
                aria-label="Dismiss status"
                onClick={onDismissStatus}
              >
                <X />
              </Button>
            </>
          )}
        </div>
      )}
    </>
  );
}
