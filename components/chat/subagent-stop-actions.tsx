"use client";

import type { ArcadiaSubagent } from "@/lib/arcadia/multitask/types";

import { useState } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/third-party/ui/button";

type StopAction = "dismiss" | "resume";

/** Which orchestrator the board belongs to, and how to re-read it once something changed. */
export type SubagentStopControls = {
  orchestratorThreadId: string;
  refreshBoard: () => void;
};

type StoppedAgentProps = { agent: ArcadiaSubagent; controls: SubagentStopControls };

const FAILED = "That didn't work. Try again.";

/** Whether this subagent's latest run stopped with something for the user to do about it. */
export function hasSubagentStopActions(agent: ArcadiaSubagent): boolean {
  if (!agent.threadId || agent.status === "working") return false;

  return agent.status === "blocked" || agent.resumable === true;
}

function useStopAction({ agent, controls }: StoppedAgentProps) {
  const [sent, setSent] = useState<{ action: StopAction; statusAt?: number } | null>(null);
  // Held until the board shows the new status, so a second click can't act on the old one.
  const pending = sent && sent.statusAt === agent.statusAt ? sent.action : null;

  const send = async (action: StopAction) => {
    if (pending) return;
    setSent({ action, statusAt: agent.statusAt });
    try {
      const response = await fetch(
        `/api/chat/${encodeURIComponent(controls.orchestratorThreadId)}/arcadia/subagents/${encodeURIComponent(agent.threadId!)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, statusAt: agent.statusAt ?? null }),
        }
      );

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: unknown } | null;

        toast.error(typeof body?.error === "string" ? body.error : FAILED);
        setSent(null);
      }
    } catch {
      toast.error(FAILED);
      setSent(null);
    }
    controls.refreshBoard();
  };

  return { pending, send };
}

/** Why the run stopped, with Resume and Dismiss. */
export function SubagentStopActions({ agent, controls }: StoppedAgentProps) {
  const { pending, send } = useStopAction({ agent, controls });
  const reported = agent.status === "done";

  return (
    <div className="flex flex-wrap items-center justify-end gap-inline-sm px-inset-sm pb-stack-sm">
      {agent.stoppedBecause && (
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          {reported ? "Wrapped up early" : "Stopped"} because {agent.stoppedBecause}.
        </p>
      )}
      <div className="flex shrink-0 items-center gap-inline-sm">
        {agent.status === "blocked" && (
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 text-muted-foreground"
            aria-label={`Dismiss ${agent.name}`}
            disabled={pending !== null}
            onClick={() => void send("dismiss")}
          >
            {pending === "dismiss" ? "Dismissing…" : "Dismiss"}
          </Button>
        )}
        {agent.resumable && (
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            aria-label={`Resume ${agent.name}`}
            disabled={pending !== null}
            onClick={() => void send("resume")}
          >
            {pending === "resume" ? "Resuming…" : "Resume"}
          </Button>
        )}
      </div>
    </div>
  );
}

/** The strip's own Dismiss, so a stopped subagent can be cleared without opening its row. */
export function DismissSubagentButton({ agent, controls }: StoppedAgentProps) {
  const { pending, send } = useStopAction({ agent, controls });

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-11 text-muted-foreground"
      aria-label={`Dismiss ${agent.name}`}
      disabled={pending !== null}
      onClick={() => void send("dismiss")}
    >
      <X aria-hidden />
    </Button>
  );
}
