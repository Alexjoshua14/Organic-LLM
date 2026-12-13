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
  if (actionStatus.state === "idle") return null;
  const failed = actionStatus.state === "error";

  return (
    <div
      className={cn(
        "flex min-w-0 shrink-0 items-center justify-center gap-inline-sm text-sm text-muted-foreground",
        failed && "text-destructive"
      )}
      role={failed ? "alert" : "status"}
    >
      {actionStatus.state === "loading" ? (
        <ChatThinking text={actionStatus.text} />
      ) : (
        <>
          <span className="min-w-0 break-words">{actionStatus.text}</span>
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
  );
}
