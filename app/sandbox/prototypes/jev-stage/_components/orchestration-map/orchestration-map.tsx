"use client";

import type { ComponentPropsWithoutRef } from "react";
import type { AgentDotState } from "@/components/agents/agent-dot-grid-motion";
import type { JevApprovalCard } from "@/lib/jev-stage/approval-schema";
import type { JevStageTraceEvent, JevStageTurnInsight } from "@/lib/jev-stage/schema";
import type { StageState } from "@/lib/stage/schema";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { Map as MapIcon, X } from "lucide-react";

import { OrchestrationFocus } from "./orchestration-focus";
import { OrchestrationMapFallback } from "./orchestration-map-fallback";
import { ORCHESTRATION_MAP_ENTER_MS } from "./orchestration-map-motion";
import { preferExpeditionFallback } from "./orchestration-map-theme";
import { buildExpeditionParty, partyMemberById } from "./orchestration-party";
import styles from "./orchestration-map.module.css";

import { cn } from "@/lib/utils";

const OrchestrationMapCanvas = dynamic(() => import("./orchestration-map-canvas"), {
  ssr: false,
  loading: () => null,
});

export type OrchestrationMapProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  stage: StageState | null | undefined;
  organicState: AgentDotState;
  organicStatus: string;
  submittedMessage: string | null;
  liveTrace: JevStageTraceEvent[];
  insights: JevStageTurnInsight[];
  approvals: JevApprovalCard[];
  interruptionNeedsAction: boolean;
  turnWorking: boolean;
  turnFailed: boolean;
};

export function OrchestrationMapToggle({
  open,
  onOpenChange,
  attention,
  className,
  ...buttonProps
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  attention?: boolean;
} & Omit<ComponentPropsWithoutRef<"button">, "type" | "onClick" | "children" | "aria-pressed">) {
  return (
    <button
      {...buttonProps}
      type="button"
      aria-pressed={open}
      aria-label={open ? "Hide expedition map" : "Show expedition map"}
      title="Expedition map"
      className={cn(
        "stage-tool organic-focus organic-lumen-interactive inline-flex min-h-11 min-w-11 items-center justify-center gap-inline-sm",
        attention && "organic-lumen-attention",
        className
      )}
      data-dim-background
      onClick={() => onOpenChange(!open)}
    >
      <MapIcon aria-hidden size={15} />
      <span className="hidden @md:inline">Map</span>
    </button>
  );
}

export function OrchestrationMap({
  open,
  onOpenChange,
  stage,
  organicState,
  organicStatus,
  submittedMessage,
  liveTrace,
  insights,
  approvals,
  interruptionNeedsAction,
  turnWorking,
  turnFailed,
}: OrchestrationMapProps) {
  const party = useMemo(
    () =>
      buildExpeditionParty({
        stage,
        organicState,
        organicStatus,
        submittedMessage,
        liveTrace,
        insights,
        approvals,
        interruptionNeedsAction,
        turnWorking,
        turnFailed,
      }),
    [
      stage,
      organicState,
      organicStatus,
      submittedMessage,
      liveTrace,
      insights,
      approvals,
      interruptionNeedsAction,
      turnWorking,
      turnFailed,
    ]
  );
  const [focusedId, setFocusedId] = useState<string | null>(party.focusedDefaultId);
  const [useFallback, setUseFallback] = useState(true);
  const [mountedCanvas, setMountedCanvas] = useState(false);

  useEffect(() => {
    setUseFallback(preferExpeditionFallback());
  }, []);

  useEffect(() => {
    if (!open) {
      setMountedCanvas(false);

      return;
    }
    if (useFallback) return;
    // Lazy: only load the Three scene after the panel is open and fallback is ruled out.
    const idle = window.requestIdleCallback?.(() => setMountedCanvas(true));
    const timer =
      idle == null
        ? window.setTimeout(() => setMountedCanvas(true), ORCHESTRATION_MAP_ENTER_MS)
        : null;

    return () => {
      if (idle != null) window.cancelIdleCallback?.(idle);
      if (timer != null) window.clearTimeout(timer);
    };
  }, [open, useFallback]);

  useEffect(() => {
    if (!open) return;
    setFocusedId(party.focusedDefaultId);
  }, [open, party.focusedDefaultId, party.phase]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOpenChange(false);
    };

    window.addEventListener("keydown", onKey);

    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  const focused = partyMemberById(party, focusedId);

  if (!open) return null;

  return (
    <section
      aria-label="Agent expedition map"
      className={cn(
        styles.panel,
        "organic-lumen-surface pointer-events-auto h-full min-h-0 w-full motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95"
      )}
      data-expedition-phase={party.phase}
    >
      <header className={styles.header}>
        <p className="m-0 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Expedition
        </p>
        <p className="m-0 min-w-0 flex-1 text-sm text-foreground">{party.phaseLabel}</p>
        <button
          type="button"
          className="organic-focus organic-lumen-interactive inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-sm text-muted-foreground"
          aria-label="Close expedition map"
          onClick={() => onOpenChange(false)}
        >
          <X aria-hidden size={16} />
        </button>
      </header>
      <div className={styles.body}>
        <div className={styles.field} role="group" aria-label="Party field">
          {useFallback || !mountedCanvas ? (
            <OrchestrationMapFallback party={party} focusedId={focusedId} onFocus={setFocusedId} />
          ) : (
            <OrchestrationMapCanvas
              party={party}
              focusedId={focusedId}
              onFocus={setFocusedId}
              onContextLost={() => setUseFallback(true)}
            />
          )}
        </div>
        <aside className={styles.sidebar}>
          <OrchestrationFocus party={party} focused={focused} />
        </aside>
      </div>
      <span className="sr-only" aria-live="polite">
        {party.phaseLabel}
        {focused ? `. Focused ${focused.name}: ${focused.statusLabel}` : ""}
      </span>
    </section>
  );
}
