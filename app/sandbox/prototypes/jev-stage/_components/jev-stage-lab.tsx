"use client";

import type { ReactNode } from "react";
import type { AgentDotState } from "@/components/agents/agent-dot-grid-motion";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useLumenActivity, useLumenPress } from "@coalescence-labs/design/lumen";
import { ArrowLeft, Layers, ListTree } from "lucide-react";
import { Dialog } from "radix-ui";

import { JevStageInterruptionNotice } from "./jev-stage-interruption";
import { JevStageMessage } from "./jev-stage-message";
import { JevStageStatus } from "./jev-stage-status";
import { OrchestrationMap, OrchestrationMapToggle } from "./orchestration-map";

import { AGENT_DOT_COMPLETION_MS } from "@/components/agents/agent-dot-grid-motion";
import { RippleTextScope, useRippleTextGate } from "@/components/design-system/ripple-text";
import { seeRippleText } from "@/components/design-system/ripple-text-gate";
import { JevStageApprovalCard } from "@/components/jev-stage/approval-card";
import { JevStageInsightPanel } from "@/components/jev-stage/insight-panel";
import { useJevStage } from "@/components/jev-stage/use-jev-stage";
import { useVoiceSessionOptional } from "@/components/voice/voice-session-provider";
import { StageView } from "@/components/stage/stage";
import { stageReplyTurn } from "@/components/stage/stage-response";
import { useIsMobile } from "@/hooks/use-mobile";
import { interruptionNeedsAction, interruptionPlaceholder } from "@/lib/jev-stage/interruption";
import { strataHref } from "@/lib/strata/routes";
import { cn } from "@/lib/utils";

export function JevStageLab({ strata }: { strata?: { selection: string; content: ReactNode } }) {
  const strataSelection = strata?.selection;
  const strataActive = strataSelection !== undefined;
  const openStrataRef = useRef<HTMLAnchorElement>(null);
  const workspaceRef = useRef<HTMLElement>(null);
  const wasInStrata = useRef(false);

  useEffect(() => {
    if (strataActive) workspaceRef.current?.focus();
    else if (wasInStrata.current) openStrataRef.current?.focus();
    wasInStrata.current = strataActive;
  }, [strataActive, strataSelection]);

  const stage = useJevStage();
  const voice = useVoiceSessionOptional();
  const voiceWorking = voice?.jevStage && voice.phase === "thinking";
  const pendingApproval = stage.approvals[0];
  const isMobile = useIsMobile();
  const [insightOpen, setInsightOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const mapDismissed = useRef(false);
  const [conversationRail, setConversationRail] = useState<HTMLDivElement | null>(null);
  const activeDesign = stage.state?.design;
  const designStatus = stage.designerStatus ?? activeDesign?.error;
  const working = stage.working;
  const latestTurn = stage.insights.at(-1);
  const outcome = latestTurn?.outcome;
  const completedTurnId = outcome === "ok" ? latestTurn?.turnId : undefined;
  const [settledTurnId, setSettledTurnId] = useState<string>();
  const interruption = stage.interruption;
  const needsAction = !!interruption && interruptionNeedsAction(interruption);
  const agentState: AgentDotState =
    working || voiceWorking || stage.sending || stage.designerStatus
      ? "working"
      : stage.error ||
          needsAction ||
          activeDesign?.status === "failed" ||
          (outcome && outcome !== "ok")
        ? "blocked"
        : completedTurnId && settledTurnId !== completedTurnId
          ? "complete"
          : "idle";

  const lumenScope = useRef<HTMLDivElement>(null);
  // Text that arrives while the person watches ripples; the first load stays still.
  const ripple = useRippleTextGate(!stage.loading);

  useEffect(() => {
    // Replies that land behind pieces should already be settled when the home view opens.
    if (!stage.state) return;
    for (const reply of stage.state.messages) {
      if (reply.role === "assistant") {
        seeRippleText(
          ripple,
          `reply:${reply.author ? reply.id : stageReplyTurn(stage.state, reply)}`
        );
      }
    }
  }, [ripple, stage.state?.messages]);

  useLumenPress(lumenScope);

  // Organic's button carries the Lumen for typed and voice turns and approval decisions, since the
  // control that started them may be gone. Only a turn that finished during this activity counts
  // toward its outcome; an error, a dropped send or a failed turn is never reported as success.
  const activityPending = working || !!voiceWorking || stage.sending || stage.deciding;
  const [activity, setActivity] = useState({ pending: false, turnAtStart: latestTurn?.turnId });

  if (activity.pending !== activityPending) {
    setActivity({
      pending: activityPending,
      turnAtStart: activityPending ? latestTurn?.turnId : activity.turnAtStart,
    });
  }
  const turnFailed = !!latestTurn && latestTurn.turnId !== activity.turnAtStart && outcome !== "ok";
  const orbLumen = useLumenActivity(activityPending, !!stage.error || needsAction || turnFailed);

  useEffect(() => {
    if (agentState !== "complete" || !completedTurnId) return;
    const timer = window.setTimeout(
      () => setSettledTurnId(completedTurnId),
      AGENT_DOT_COMPLETION_MS
    );

    return () => window.clearTimeout(timer);
  }, [agentState, completedTurnId]);

  // Surface the expedition map when a real party or decision appears; never reopen after dismiss.
  useEffect(() => {
    if (mapDismissed.current) return;
    const partyOnField =
      !!pendingApproval ||
      !!activeDesign ||
      (stage.state?.subagents?.some(
        (agent) =>
          agent.status === "queued" ||
          agent.status === "working" ||
          agent.status === "canceling" ||
          agent.status === "failed"
      ) ??
        false);

    if (partyOnField) setMapOpen(true);
  }, [pendingApproval, activeDesign, stage.state?.subagents]);

  const lab = (
    <Dialog.Root open={!strataActive && isMobile && insightOpen} onOpenChange={setInsightOpen}>
      {/* Lumen stands in for hover fills across the lab: see docs/design/lumen.md (Scope). */}
      <div ref={lumenScope} className="organic-lumen-scope @container relative flex min-h-0 flex-1">
        <div
          className="jev-stage relative flex min-h-0 min-w-0 flex-1 flex-col"
          data-adaptive-active={pendingApproval || stage.deciding ? "true" : undefined}
        >
          <span aria-live="polite" className="sr-only">
            {stage.streamingText}
          </span>
          <StageView
            scripted
            active={!strataActive}
            jevStage
            approvalBusy={stage.deciding}
            approval={
              pendingApproval && !stage.deciding
                ? {
                    decide: (approved, note) =>
                      stage.decideApproval(pendingApproval.id, approved, note),
                    render: (onDecide) => (
                      <div data-dim-background className="contents">
                        <JevStageApprovalCard
                          approval={pendingApproval}
                          remaining={stage.approvals.length - 1}
                          onDecide={onDecide}
                        />
                      </div>
                    ),
                  }
                : undefined
            }
            workspaceView={
              mapOpen ? (
                <OrchestrationMap
                  open={mapOpen}
                  onOpenChange={(next) => {
                    mapDismissed.current = !next;
                    setMapOpen(next);
                  }}
                  stage={stage.state}
                  organicState={agentState}
                  organicStatus={
                    interruption
                      ? ""
                      : stage.submittedMessage
                        ? stage.turnStatus
                        : (stage.correctionStatus ??
                          stage.designerStatus ??
                          (working ? "Working on earlier requests" : "Resting"))
                  }
                  submittedMessage={stage.submittedMessage?.text ?? null}
                  liveTrace={stage.liveTrace}
                  insights={stage.insights}
                  approvals={stage.approvals}
                  interruptionNeedsAction={needsAction}
                  turnWorking={working || !!voiceWorking || stage.sending}
                  turnFailed={
                    !!stage.error ||
                    (!!outcome && outcome !== "ok") ||
                    activeDesign?.status === "failed"
                  }
                />
              ) : null
            }
            defaultWebSearch
            stackPiecesOnMobile
            stage={stage}
            // The reply reads in the response pane as it streams; the saved reply takes over in place.
            liveReply={
              stage.submittedMessage && stage.streamingText
                ? { turnId: stage.submittedMessage.id, text: stage.streamingText }
                : null
            }
            agentState={agentState}
            conversationRail={conversationRail}
            pageNavigation={
              <Link
                aria-label="Back to prototypes"
                className="organic-focus flex min-h-11 min-w-11 shrink-0 items-center text-sm text-muted-foreground @sm:pe-inset-sm"
                data-dim-background
                href="/sandbox/prototypes"
              >
                <span className="grid size-11 place-items-center md:size-9">
                  <ArrowLeft aria-hidden className="size-4" />
                </span>
                <span className="hidden @sm:inline">Prototypes</span>
              </Link>
            }
            composerPlaceholder={
              interruption ? interruptionPlaceholder(interruption) : "Ask Organic…"
            }
            composerNotice={
              interruption && (
                <JevStageInterruptionNotice
                  key={interruption.requestId}
                  busy={stage.sending}
                  interruption={interruption}
                  onDismiss={stage.dismiss}
                  onResend={stage.resend}
                />
              )
            }
            noticeClassName="organic-lumen-attention"
            pieceClassName="organic-lumen-surface"
            agentButtonProps={orbLumen.props}
            extraTools={
              <>
                <Link
                  ref={openStrataRef}
                  href={strataHref("stage")}
                  className="stage-tool w-11 justify-center md:w-auto md:px-inset-sm"
                  aria-label="Strata"
                  data-dim-background
                >
                  <Layers aria-hidden className="size-4" />
                  <span className="hidden md:inline">Strata</span>
                </Link>
                <OrchestrationMapToggle
                  open={mapOpen}
                  onOpenChange={(next) => {
                    mapDismissed.current = !next;
                    setMapOpen(next);
                  }}
                  attention={!!pendingApproval || needsAction}
                  className="w-11 justify-center md:w-auto md:px-inset-sm"
                />
                <div className="md:hidden">
                  <Dialog.Trigger
                    className="stage-tool w-11 justify-center"
                    aria-label="Insight"
                    data-dim-background
                    type="button"
                  >
                    <ListTree aria-hidden size={15} />
                  </Dialog.Trigger>
                </div>
              </>
            }
            agentMessage={
              stage.submittedMessage && !interruption ? (
                <JevStageMessage
                  key={stage.submittedMessage.id}
                  text={stage.submittedMessage.text}
                />
              ) : null
            }
            renderAgentStatus={(status) => {
              if (interruption) return "";
              const text = stage.submittedMessage
                ? stage.turnStatus
                : (stage.correctionStatus ??
                  stage.designerStatus ??
                  (working ? "Working on earlier requests" : status));
              // A turn's steps and the designer's progress ripple once each; Stage's label stays still.
              const owner =
                stage.submittedMessage?.id ?? (stage.designerStatus ? activeDesign?.id : undefined);

              return (
                <JevStageStatus
                  className={
                    stage.submittedMessage || stage.designerStatus
                      ? cn(
                          "w-full shrink-0 break-words text-xs font-medium",
                          stage.submittedMessage ? "mt-1" : "mt-2",
                          stage.submittedMessage && !working
                            ? "text-destructive"
                            : "text-foreground"
                        )
                      : "stage-agent-status"
                  }
                  rippleKey={owner && `${owner}:${text}`}
                  text={text}
                  working={stage.submittedMessage ? working : !!stage.designerStatus}
                />
              );
            }}
          />
          <div
            data-dim-background
            className="pointer-events-none absolute inset-x-4 bottom-28 top-28 z-20"
          >
            {!mapOpen && (
              <JevStageInsightPanel
                insights={stage.insights}
                design={
                  activeDesign && designStatus
                    ? { turnId: activeDesign.id, status: designStatus }
                    : undefined
                }
                live={
                  stage.submittedMessage &&
                  !stage.insights.some((insight) => insight.turnId === stage.submittedMessage?.id)
                    ? {
                        id: stage.submittedMessage.id,
                        text: stage.submittedMessage.text,
                        status: working ? stage.turnStatus : (stage.error ?? stage.turnStatus),
                        events: stage.liveTrace,
                        admission: stage.admissionTiming,
                      }
                    : undefined
                }
                onEval={stage.setEval}
              />
            )}
          </div>
        </div>
        <div
          ref={setConversationRail}
          data-dim-background
          className="absolute inset-x-4 bottom-28 top-(--page-nav-clearance) z-30 overflow-hidden rounded-xl border border-border bg-background empty:hidden md:relative md:inset-auto md:z-auto md:mt-(--page-nav-clearance) md:w-64 md:shrink-0 md:rounded-none md:border-y-0 md:border-r-0 xl:w-80"
        />
      </div>
    </Dialog.Root>
  );

  return (
    <>
      <div
        className={cn("flex min-h-0 min-w-0 flex-1", strataActive && "invisible absolute inset-0 overflow-hidden")}
        inert={strataActive}
        aria-hidden={strataActive || undefined}
      >
        <RippleTextScope gate={ripple}>{lab}</RippleTextScope>
      </div>
      {strata && (
        <section
          ref={workspaceRef}
          tabIndex={-1}
          aria-label="Strata workspace"
          className="flex min-h-0 min-w-0 flex-1 flex-col"
        >
          {strata.content}
        </section>
      )}
    </>
  );
}
