"use client";

import type { JevStageInterruption } from "@/lib/jev-stage/interruption";

import { useEffect, useState } from "react";
import { useLumenRequest } from "@coalescence-labs/design/lumen";

import { JevStageMessage } from "./jev-stage-message";

import { ChatThinking } from "@/components/chat/chat-loading";
import { glass } from "@/components/design-system/primitives";
import { JEV_STAGE_ELAPSED_TICK_MS } from "@/lib/jev-stage/constants";
import { interruptionNeedsAction, interruptionStatus } from "@/lib/jev-stage/interruption";
import { cn } from "@/lib/utils";

/**
 * A dropped turn above CoreInput. When the person has to act, the notice carries the shared
 * attention Lumen and Send again is the primary button; while Jev is still replying, it only
 * reports the wait. Key it by request ID, so Send again keeps its Lumen across a retry.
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
  /** Resolves true when the resend reached Jev. */
  onResend: () => Promise<boolean>;
  onDismiss: () => void;
}) {
  // Seeded on mount; the effect below refreshes it while checking.
  const [now, setNow] = useState(() => Date.now());
  const waiting = interruption.kind === "checking" || interruption.resending;
  const needsAction = interruptionNeedsAction(interruption);
  const lumen = useLumenRequest();

  useEffect(() => {
    if (interruption.kind !== "checking") return;
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, JEV_STAGE_ELAPSED_TICK_MS);

    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [interruption.kind]);

  const status = interruptionStatus(
    interruption,
    interruption.kind === "checking" ? now - interruption.startedAt : undefined
  );

  return (
    <section
      aria-label="Interrupted message"
      className={cn(
        glass({ opaque: true }),
        "pointer-events-auto mb-stack-sm flex flex-wrap items-center gap-x-inline-sm gap-y-stack-xs rounded-xl px-inset-md py-inset-sm text-sm",
        needsAction && "organic-lumen-attention"
      )}
    >
      <div className="flex min-w-0 grow basis-48 flex-col gap-stack-xs">
        <p aria-live="polite" className="text-sm font-medium text-foreground">
          {waiting ? <ChatThinking as="span" text={status} /> : status}
        </p>
        <JevStageMessage
          className="mt-0 max-w-none px-0 text-start text-xs"
          text={interruption.message}
        />
        {interruption.detail ? (
          <p className="text-xs text-muted-foreground">{interruption.detail}</p>
        ) : null}
      </div>
      <div className="ms-auto flex flex-wrap items-center justify-end gap-inline-sm">
        <button
          type="button"
          className="organic-focus inline-flex min-h-11 items-center rounded-lg px-inset-sm text-sm text-muted-foreground"
          onClick={onDismiss}
        >
          Dismiss
        </button>
        <button
          {...lumen.props}
          type="button"
          aria-busy={interruption.resending || undefined}
          className={cn(
            "organic-focus inline-flex min-h-11 items-center rounded-lg px-inset-sm text-sm",
            needsAction ? "bg-primary font-medium text-primary-foreground" : "text-muted-foreground"
          )}
          disabled={busy || interruption.resending}
          onClick={() => void lumen.track(onResend(), (reached) => reached)}
        >
          Send again
        </button>
      </div>
    </section>
  );
}
