"use client";

import type { ArcadiaMultitaskSendTarget } from "@/lib/arcadia/multitask/layout-mode";
import type { ArcadiaSubagent, ArcadiaSubagentStatus } from "@/lib/arcadia/multitask/types";
import type { ReactNode, Ref } from "react";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "framer-motion";

import { AgentVoiceButton, type AgentVoiceState } from "./agent-voice-button";
import {
  SEND_TARGET_ENTER_MS,
  SEND_TARGET_EXIT_MS,
  SEND_TARGET_EASE,
  SEND_TARGET_REST_SCALE,
} from "./send-target-picker-motion";

import { ComposerActionButton } from "@/components/chat/composer-action-button";
import { glass } from "@/components/design-system/primitives";
import { ARCADIA_ORCHESTRATOR_SPEAK_ID } from "@/lib/arcadia/multitask/orchestrator-speak";
import { cn } from "@/lib/utils";

/** Voice line per roster slot, keyed by agent id (the orchestrator uses its reserved id). */
export type SendTargetVoice = {
  stateFor: (agentId: string) => AgentVoiceState;
  disabledFor: (agentId: string) => boolean;
  onToggle: (agentId: string) => void;
};

type SendTargetPickerProps = {
  agents: ArcadiaSubagent[];
  sendTarget: ArcadiaMultitaskSendTarget;
  onChange: (next: ArcadiaMultitaskSendTarget) => void;
  /** Adds each agent's OrganicAgent as its voice button. */
  voice?: SendTargetVoice;
  className?: string;
};

type RosterSlot = {
  id: string;
  name: string;
  seed: string;
  status: ArcadiaSubagentStatus;
  target: ArcadiaMultitaskSendTarget;
};

/**
 * The current recipient's name and voice mark on one row. The name unfolds the roster in place,
 * each name above its own mark, over the page so the chat below never moves. The positioned
 * ancestor sets how far the roster may spread.
 */
export function SendTargetPicker({
  agents,
  sendTarget,
  onChange,
  voice,
  className,
}: SendTargetPickerProps) {
  const [expanded, setExpanded] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const activeSlotRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef(false);
  const rosterId = useId();
  const reduceMotion = useReducedMotion();
  const slots = useMemo<RosterSlot[]>(
    () => [
      {
        id: ARCADIA_ORCHESTRATOR_SPEAK_ID,
        name: "Orchestrator",
        seed: ARCADIA_ORCHESTRATOR_SPEAK_ID,
        status: agents.some((agent) => agent.status === "working") ? "working" : "idle",
        target: { kind: "orchestrator" },
      },
      ...agents.map((agent) => ({
        id: agent.id,
        name: agent.name,
        seed: agent.activitySeed ?? agent.id,
        status: agent.status,
        target: { kind: "subagent", agentId: agent.id } as const,
      })),
    ],
    [agents]
  );
  const activeId =
    sendTarget.kind === "orchestrator" ? ARCADIA_ORCHESTRATOR_SPEAK_ID : sendTarget.agentId;
  const active = slots.find((slot) => slot.id === activeId) ?? slots[0]!;

  const close = useCallback((restoreFocus: boolean) => {
    restoreFocusRef.current = restoreFocus;
    setExpanded(false);
  }, []);

  useEffect(() => {
    if (expanded) activeSlotRef.current?.focus();
    else if (restoreFocusRef.current) triggerRef.current?.focus();
    restoreFocusRef.current = false;
  }, [expanded]);

  useEffect(() => {
    if (!expanded) return;

    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) close(false);
    };

    document.addEventListener("pointerdown", onPointerDown);

    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [close, expanded]);

  const dismissOnEscape = (event: {
    key: string;
    preventDefault: () => void;
    stopPropagation: () => void;
  }) => {
    if (event.key !== "Escape" || !expanded) return;

    event.preventDefault();
    event.stopPropagation();
    close(true);
  };

  const voiceButton = (slot: RosterSlot, after?: () => void) =>
    voice ? (
      <AgentVoiceButton
        agentId={slot.id}
        disabled={voice.disabledFor(slot.id)}
        name={slot.name}
        seed={slot.seed}
        status={slot.status}
        voice={voice.stateFor(slot.id)}
        onClick={() => {
          after?.();
          voice.onToggle(slot.id);
        }}
        onKeyDown={dismissOnEscape}
      />
    ) : null;

  return (
    <div
      ref={rootRef}
      aria-label="Message recipient"
      className={cn("min-w-0 select-none", className)}
      role="group"
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;

        if (expanded && next && !rootRef.current?.contains(next)) close(false);
      }}
    >
      <div
        aria-hidden={expanded || undefined}
        className={cn(
          "flex min-w-0 items-center gap-inline-sm",
          expanded && "invisible pointer-events-none"
        )}
        inert={expanded || undefined}
      >
        <RecipientName
          active
          aria-controls={rosterId}
          aria-expanded={expanded}
          buttonRef={triggerRef}
          onClick={() => setExpanded(true)}
          onKeyDown={dismissOnEscape}
        >
          {active.name}
        </RecipientName>
        {voiceButton(active)}
      </div>
      <AnimatePresence>
        {expanded ? (
          <RosterPanel id={rosterId} reduceMotion={Boolean(reduceMotion)}>
            {slots.map((slot) => {
              const selected = slot.id === active.id;

              return (
                <div
                  key={slot.id}
                  className="flex min-w-0 shrink-0 flex-col items-center gap-inline-xs"
                >
                  <RecipientName
                    active={selected}
                    aria-expanded={selected ? true : undefined}
                    buttonRef={selected ? activeSlotRef : undefined}
                    onClick={() => {
                      if (!selected) onChange(slot.target);
                      close(true);
                    }}
                    onKeyDown={dismissOnEscape}
                  >
                    {slot.name}
                  </RecipientName>
                  {voiceButton(slot, () => close(true))}
                </div>
              );
            })}
          </RosterPanel>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function RecipientName({
  active,
  buttonRef,
  children,
  ...props
}: {
  active: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  children: ReactNode;
  onClick: () => void;
  onKeyDown?: (event: {
    key: string;
    preventDefault: () => void;
    stopPropagation: () => void;
  }) => void;
  "aria-controls"?: string;
  "aria-expanded"?: boolean;
}) {
  return (
    <ComposerActionButton
      ref={buttonRef}
      aria-pressed={active}
      className={cn(
        "h-10 w-auto min-w-0 max-w-full rounded-full px-2 text-xs font-medium sm:px-3 sm:text-sm",
        active ? "text-foreground" : "border-border/50 text-foreground/85"
      )}
      engaged={active}
      type="button"
      {...props}
    >
      <span className="truncate">{children}</span>
    </ComposerActionButton>
  );
}

/** Inert while it leaves, so a closing roster never competes with the row for focus or clicks. */
function RosterPanel({
  id,
  reduceMotion,
  children,
}: {
  id: string;
  reduceMotion: boolean;
  children: ReactNode;
}) {
  const present = useIsPresent();
  const rest = { opacity: 0, scale: reduceMotion ? 1 : SEND_TARGET_REST_SCALE };

  return (
    <motion.div
      animate={{ opacity: 1, scale: 1 }}
      aria-hidden={present ? undefined : true}
      className={cn(
        glass({ opaque: true }),
        "absolute inset-x-2 top-0 z-30 max-h-svh origin-top-left overflow-auto sm:inset-x-4 sm:w-fit rounded-2xl border border-border/50 shadow-lg",
        "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        !present && "pointer-events-none"
      )}
      data-recipient-roster=""
      exit={{
        ...rest,
        transition: {
          duration: reduceMotion ? 0 : SEND_TARGET_EXIT_MS / 1000,
          ease: SEND_TARGET_EASE,
        },
      }}
      id={id}
      inert={!present || undefined}
      initial={rest}
      transition={{
        duration: reduceMotion ? 0 : SEND_TARGET_ENTER_MS / 1000,
        ease: SEND_TARGET_EASE,
      }}
    >
      <div className="grid grid-cols-3 items-start gap-2 p-inset-sm sm:flex sm:w-max">
        {children}
      </div>
    </motion.div>
  );
}
