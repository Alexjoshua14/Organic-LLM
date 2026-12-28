"use client";

import { Button } from "@/components/third-party/ui/button";
import { chatTurnNoticeCopy, type ChatTurnNotice as Notice } from "@/lib/chat/turn-notice";

/** Says plainly that a reply is no longer being followed, in place of a live status. */
export function ChatTurnNotice({ notice }: { notice: Notice }) {
  return (
    <div
      className="not-prose space-y-stack-xs rounded-lg border border-border p-inset-sm text-sm"
      role="status"
    >
      <p className="text-muted-foreground">{chatTurnNoticeCopy(notice)}</p>
      {notice !== "interrupted" && (
        <Button
          className="min-h-11"
          onClick={() => window.location.reload()}
          type="button"
          variant="outline"
        >
          Reload chat
        </Button>
      )}
    </div>
  );
}
