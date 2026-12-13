"use client";

import type { ChatTurnStopReason } from "@/lib/chat/chat-turn-stop";

import { toast } from "sonner";

import { useGenUIChatActions } from "./gen-ui/chat-actions";

import { Button } from "@/components/third-party/ui/button";
import { chatTurnStopCopy } from "@/lib/chat/chat-turn-stop";

const RECOVERY_PROMPT =
  "Continue from where you left off using the results already in this thread. You may check the outcome of any unconfirmed tool calls. Ask me before repeating any unconfirmed write.";

export function ChatTurnRecovery({
  reason,
  canRecover,
}: {
  reason: ChatTurnStopReason;
  canRecover: boolean;
}) {
  const actions = useGenUIChatActions();
  const needsNewInput = reason === "plan-limit" || reason === "content-filter";

  return (
    <div className="not-prose space-y-stack-xs rounded-lg border border-border p-inset-sm text-sm">
      <p className="text-muted-foreground">{chatTurnStopCopy(reason)}</p>
      {canRecover && actions && !needsNewInput && (
        <>
          <p className="text-muted-foreground">
            Organic can check unconfirmed actions and continue with the results it has.
          </p>
          <Button
            className="min-h-11"
            onClick={() => {
              void actions.send(RECOVERY_PROMPT).catch((error: unknown) => {
                toast.error(
                  error instanceof Error ? error.message : "Couldn’t continue this reply."
                );
              });
            }}
            type="button"
            variant="outline"
          >
            Approve and continue
          </Button>
        </>
      )}
    </div>
  );
}
