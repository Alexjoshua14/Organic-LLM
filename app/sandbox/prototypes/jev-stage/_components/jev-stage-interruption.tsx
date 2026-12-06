"use client";

import type { JevStageInterruption } from "@/lib/jev-stage/interruption";

import { useEffect, useState } from "react";

import { ChatThinking } from "@/components/chat/chat-loading";
import { JEV_STAGE_ELAPSED_TICK_MS } from "@/lib/jev-stage/constants";
import { interruptionNeedsAction, interruptionStatus } from "@/lib/jev-stage/interruption";
import { cn } from "@/lib/utils";

/**
 * A dropped turn under Organic. When the person has to act, the notice carries the shared
 * attention Lumen and Send again is the primary button; while Jev is still replying, it only
 * reports the wait. Key it by request and kind so the elapsed clock starts fresh.
 */
export function JevStageInterruptionNotice({
  interruption,
  busy,
  onResend,
  onDismiss,
}: {
  interruption: JevStageInterruption;
  /** Another message is still being admitted, so Send again has to wait. */
  busy: boolean;
  onResend: () => void;
  onDismiss: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const waiting = interruption.kind === "checking" || interruption.resending;
  const needsAction = interruptionNeedsAction(interruption);

  useEffect(() => {
    if (interruption.kind !== "checking") return;
    const timer = window.setInterval(() => setNow(Date.now()), JEV_STAGE_ELAPSED_TICK_MS);

    return () => window.clearInterval(timer);
  }, [interruption.kind]);

  const status = interruptionStatus(
    interruption,
    interruption.kind === "checking" ? now - interruption.startedAt : undefined
  );

  return (
    <section
      aria-label="Your message"
      className={cn(
        "pointer-events-auto mt-2 flex w-full max-w-sm flex-col items-center gap-stack-xs rounded-xl p-inset-sm text-center",
        needsAction && "organic-lumen-attention border border-border bg-background"
      )}
    >
      <p aria-live="polite" className="text-xs font-medium text-foreground">
        {waiting ? <ChatThinking as="span" text={status} /> : status}
      </p>
      {interruption.detail ? (
        <p className="text-2xs text-muted-foreground">{interruption.detail}</p>
      ) : null}
      <div className="flex flex-wrap items-center justify-center gap-inline-sm">
        <button
          type="button"
          className="organic-focus inline-flex min-h-11 items-center rounded-lg px-inset-sm text-sm text-muted-foreground"
          onClick={onDismiss}
        >
          Dismiss
        </button>
        <button
          type="button"
          aria-busy={interruption.resending || undefined}
          className={cn(
            "organic-focus inline-flex min-h-11 items-center rounded-lg px-inset-sm text-sm",
            needsAction ? "bg-primary font-medium text-primary-foreground" : "text-muted-foreground"
          )}
          disabled={busy || interruption.resending}
          onClick={onResend}
        >
          Send again
        </button>
      </div>
    </section>
  );
}
