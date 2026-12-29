"use client";

import type { ThreadCompactionNotice as Notice } from "@/hooks/use-arcadia-compact";

import { useEffect } from "react";
import { Minimize2 } from "lucide-react";
import { useStickToBottomContext } from "use-stick-to-bottom";

import { ProcessingTextBurn } from "./processing-text-burn";

import "@/styles/ChatReasoning.css";
import "@/styles/ThreadCompaction.css";

/** `/compact` progress as a thread row, on the same line as "Thought for 3s". */
export function ThreadCompactionNotice({ notice }: { notice: Notice }) {
  const { scrollToBottom } = useStickToBottomContext();
  const running = notice.state === "running";

  // The command is typed at the composer, so its progress should be in view from there.
  useEffect(() => {
    if (running) void scrollToBottom();
  }, [running, scrollToBottom]);

  return (
    <div className="chat-reasoning thread-compaction not-prose px-4" data-compaction={notice.state}>
      <span className="chat-reasoning__header">
        <Minimize2 aria-hidden="true" className="chat-reasoning__icon" />
        <ProcessingTextBurn as="span" sustainShimmer={running} text={notice.text} />
      </span>
    </div>
  );
}
