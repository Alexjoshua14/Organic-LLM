"use client";

import type { ArcadiaSubagent } from "@/lib/arcadia/multitask/types";
import type { ArcadiaSpeakSessionPhase } from "@/lib/arcadia/multitask/speak-session";
import type { LiveVoicePhase } from "@/hooks/use-realtime-voice";

import Link from "next/link";
import { Radio } from "lucide-react";

import { SubagentSpeakGlassBar } from "@/app/sandbox/arcadia/_components/subagent-speak-glass-bar";
import { glass } from "@/components/design-system/primitives";
import { SubagentIdentityMark } from "@/components/agents/subagent-identity-mark";
import { cn } from "@/lib/utils";
import { getModelDisplayName } from "@/lib/chat/message-model";

type SubagentCardProps = {
  agent: ArcadiaSubagent;
  selected: boolean;
  speakPhase: ArcadiaSpeakSessionPhase;
  voicePhase: LiveVoicePhase;
  startedAt: number | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  onSelect: () => void;
  /** Set on the subagent whose thread is open: clicking it goes here (the orchestrator). */
  returnHref?: string;
  onReturn?: () => void;
  onSpeakTo: () => void;
  onEndSpeak: () => void;
  speakDisabled?: boolean;
};

/*
 * Hover motion. The mark travels furthest (200ms); text follows. Short organic easing, no fill
 * change — Lumen carries attention. Stops under reduced motion.
 */
const HOVER_EASE = "ease-out motion-reduce:transition-none";
const MARK_MOTION = `transition-transform duration-200 ${HOVER_EASE}`;
const TEXT_MOTION = `duration-200 ${HOVER_EASE}`;

/** Selection and keyboard focus use restrained Lumen, never a ring or hover fill. */
const LUMEN_FOCUS = "organic-focus";
const LUMEN_SELECTED = "organic-lumen-interactive";

/**
 * NEXT version, the working fork. Design changes land here first; "promote" copies this over the
 * live component and keeps this file. See docs/design/subagent-card-lab.md.
 *
 * Condensed main character for one active subagent — not a status chip, not a full page.
 */
export function NextSubagentCard({
  agent,
  selected,
  speakPhase,
  voicePhase,
  startedAt,
  localStream,
  remoteStream,
  onSelect,
  returnHref,
  onReturn,
  onSpeakTo,
  onEndSpeak,
  speakDisabled,
}: SubagentCardProps) {
  const speaking = speakPhase === "live" || speakPhase === "connecting";
  const modelName = getModelDisplayName(agent.modelId);

  const speakBar = (
    <SubagentSpeakGlassBar
      agentName={agent.name}
      disabled={speakDisabled}
      fillHeight={!speaking}
      localStream={localStream}
      phase={speakPhase}
      remoteStream={remoteStream}
      startedAt={startedAt}
      voicePhase={voicePhase}
      onEnd={onEndSpeak}
      onSpeakTo={onSpeakTo}
    />
  );

  return (
    <article
      className={cn(
        glass({ border: "none" }),
        "group/card relative isolate cursor-pointer select-none rounded-xl p-3 pb-2 transition-[box-shadow,opacity]",
        TEXT_MOTION,
        // Mark scale and type weight carry hover; no background fill. Speak opts out of scale.
        selected && LUMEN_SELECTED
      )}
    >
      {agent.threadId ? (
        <Link
          replace
          aria-label={
            returnHref ? `Back to orchestrator from ${agent.name}` : `Open ${agent.name}'s thread`
          }
          className={`absolute inset-0 z-10 cursor-pointer rounded-xl transition-shadow ${TEXT_MOTION} ${LUMEN_FOCUS}`}
          href={returnHref ?? `/sandbox/arcadia/${agent.threadId}`}
          // Opening a thread also points the composer at it; the toggle must not undo that.
          onClick={returnHref ? onReturn : selected ? undefined : onSelect}
        />
      ) : (
        <button
          aria-label={`View ${agent.name}`}
          aria-pressed={selected}
          className={`absolute inset-0 z-10 cursor-pointer rounded-xl transition-shadow ${TEXT_MOTION} ${LUMEN_FOCUS}`}
          type="button"
          onClick={onSelect}
        />
      )}
      <div className="pointer-events-none relative z-20 flex items-center gap-3">
        <div className="min-w-0 flex-1 text-left">
          <div className="flex items-start gap-3">
            <SubagentIdentityMark
              className={cn(
                "size-16 origin-[50%_63%] lg:size-[50px]",
                MARK_MOTION,
                "group-[:hover:not(:has([data-speak-glass-bar]:hover))]/card:scale-[1.3] group-[:active:not(:has([data-speak-glass-bar]:active))]/card:scale-[1.3]",
                (selected || speaking) && "scale-[1.3]"
              )}
              imageUrl={agent.identityImageUrl}
              name={agent.name}
              seed={agent.activitySeed ?? agent.id}
              state={agent.status === "done" ? "complete" : agent.status}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3
                      className={`truncate font-normal leading-tight tracking-tight text-foreground transition-[font-weight] ${TEXT_MOTION} group-[:hover:not(:has([data-speak-glass-bar]:hover))]/card:font-medium`}
                    >
                      {agent.name}
                    </h3>
                    {speaking ? (
                      <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wide text-amber-800 dark:text-amber-200">
                        <Radio aria-hidden className="size-3" />
                        Live
                      </span>
                    ) : null}
                  </div>
                  <p
                    className={`mt-px text-[10px] leading-tight uppercase tracking-wide text-muted-foreground/60 transition-colors ${TEXT_MOTION} group-[:hover:not(:has([data-speak-glass-bar]:hover))]/card:text-muted-foreground/85`}
                  >
                    {agent.role}
                  </p>
                  <p
                    className="mt-px truncate text-[10px] leading-tight text-muted-foreground/60"
                    title={agent.modelId ?? undefined}
                  >
                    {modelName ?? (agent.threadId ? "Not recorded" : "Not assigned")}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
        {!speaking ? (
          <div className="pointer-events-auto -mr-1 w-14 shrink-0 self-stretch">{speakBar}</div>
        ) : null}
      </div>
      {speaking ? <div className="relative z-20 mt-2">{speakBar}</div> : null}
    </article>
  );
}
