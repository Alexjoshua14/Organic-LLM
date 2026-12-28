"use client";

import { useRef, type ReactNode } from "react";
import { useChatStyleCardLumen } from "@/components/chat/use-chat-style-card-lumen";
import type { ArcadiaSubagent } from "@/lib/arcadia/multitask/types";
import { glass } from "@/components/design-system/primitives";

import { cn } from "@/lib/utils";
import { getModelDisplayName } from "@/lib/chat/message-model";

const HOVER_EASE = "ease-[cubic-bezier(0.25,0.46,0.45,0.94)] motion-reduce:transition-none";
const TEXT_MOTION = `duration-300 ${HOVER_EASE}`;

export function AgentCardSurface({
  selected = false,
  children,
  className,
}: {
  selected?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  useChatStyleCardLumen(hostRef, selected);
  return (
    <div ref={hostRef} className="chat-style-card-host min-w-0">
      <div className="chat-style-card-stage relative">
        {selected && <span aria-hidden className="chat-style-lumen-rim" />}
        <article
          className={cn(
            glass({ border: "none" }),
            "chat-style-card group/card relative isolate select-none rounded-xl",
            className
          )}
        >
          {children}
        </article>
      </div>
    </div>
  );
}

export function AgentCardIdentity({
  agent,
  mark,
  badge,
  children,
  assigned = true,
}: {
  agent: Pick<ArcadiaSubagent, "name" | "role" | "modelId">;
  mark: ReactNode;
  badge?: ReactNode;
  children?: ReactNode;
  assigned?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-1 items-start gap-inline-md text-left">
      {mark}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h3
            className={`truncate font-normal leading-tight tracking-tight text-foreground transition-[font-weight] ${TEXT_MOTION} group-[:hover:not(:has([data-speak-glass-bar]:hover))]/card:font-medium`}
          >
            {agent.name}
          </h3>
          {badge}
        </div>
        <p
          className={`mt-px text-2xs leading-tight uppercase tracking-wide text-muted-foreground/60 transition-colors ${TEXT_MOTION} group-[:hover:not(:has([data-speak-glass-bar]:hover))]/card:text-muted-foreground/85`}
        >
          {agent.role}
        </p>
        <p
          className="mt-px truncate text-2xs leading-tight text-muted-foreground/60"
          title={agent.modelId ?? undefined}
        >
          {getModelDisplayName(agent.modelId) ?? (assigned ? "Not recorded" : "Not assigned")}
        </p>
        {children}
      </div>
    </div>
  );
}
