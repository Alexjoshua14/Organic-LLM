"use client";

import "./thread-tuning.css";

import type { CSSProperties } from "react";

import { ComposerActionButton } from "@/components/chat/composer-action-button";
import { threadTuningMotionVars } from "@/lib/thread-tuning/motion";
import { cn } from "@/lib/utils";

/**
 * Pencil drawn in SVG so each part can move on its own: the body leans in, the underline draws
 * itself, and a Lumen point marks a pinned intent. Motion lives in thread-tuning.css.
 */
export function ThreadTuningPencilIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      className={cn("size-4 overflow-visible", className)}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.75}
      viewBox="0 0 24 24"
    >
      <g className="tt-pencil">
        <path d="M15.2 4.3a2.1 2.1 0 0 1 3 0l1.5 1.5a2.1 2.1 0 0 1 0 3L9.4 19.1 4.5 20l.9-4.9z" />
        <path d="M13.5 6l4.5 4.5" />
      </g>
      <path className="tt-draw" d="M12.5 20h7" pathLength={1} />
      <circle className="tt-dot" cx="5" cy="19.5" r="1.6" stroke="none" />
    </svg>
  );
}

type ThreadTuningEditButtonProps = {
  /** The intent panel is open. */
  active: boolean;
  /** This thread has a pinned intent. */
  pinned: boolean;
  pinnedLabel?: string;
  onClick: () => void;
  className?: string;
};

/** Sits beside the Auto pill: opens the panel where the owner says what they're working on. */
export function ThreadTuningEditButton({
  active,
  pinned,
  pinnedLabel,
  onClick,
  className,
}: ThreadTuningEditButtonProps) {
  const label = pinned
    ? `Edit thread intent${pinnedLabel ? ` (${pinnedLabel})` : ""}`
    : "Tell Auto what you're working on";

  return (
    <ComposerActionButton
      aria-expanded={active}
      aria-label={label}
      className={cn("tt-edit organic-focus size-7 min-w-7", className)}
      data-active={active ? "true" : "false"}
      data-pinned={pinned ? "true" : "false"}
      data-thread-tuning-edit
      engaged={active}
      style={threadTuningMotionVars as CSSProperties}
      title={label}
      type="button"
      onClick={onClick}
    >
      <ThreadTuningPencilIcon />
    </ComposerActionButton>
  );
}
