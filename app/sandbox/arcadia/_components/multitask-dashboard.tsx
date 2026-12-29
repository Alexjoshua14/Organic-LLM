"use client";

import type { CSSProperties, ReactNode } from "react";
import type { ArcadiaMultitaskSendTarget } from "@/lib/arcadia/multitask/layout-mode";

import dynamic from "next/dynamic";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Layers3, MessageSquare } from "lucide-react";

import { MultitaskComposerSlotProvider } from "./multitask-composer-slot";
import {
  MULTITASK_PANEL_WIDTH_MS,
  MULTITASK_PANEL_EASE,
  MULTITASK_PANEL_ENTER_MS,
  MULTITASK_PANEL_EXIT_MS,
} from "./multitask-panel-timing";
import { agentVoiceToggleAction, resolveAgentVoiceState } from "./agent-voice-button";
import { useArcadiaMultitask } from "./multitask-context";
import { runAnchoredLayoutChange } from "./multitask-scroll-anchor";
import { useVisibleSubagents } from "./use-visible-subagents";
import {
  MULTITASK_HEADER_HEIGHT_VAR,
  multitaskHeaderInsetInitial,
  useMultitaskHeaderInset,
} from "./use-multitask-header-inset";
import { useMultitaskCondensed } from "./use-multitask-condensed";

/** Board chrome — deferred until Multiagent is on so plain Arcadia stays light. */
const MultitaskSidebarGate = dynamic(() =>
  import("./multitask-sidebar-gate").then((m) => m.MultitaskSidebarGate)
);
const SendTargetPicker = dynamic(() =>
  import("./send-target-picker").then((m) => m.SendTargetPicker)
);
const SubagentCard = dynamic(() => import("./subagent-card").then((m) => m.SubagentCard));
const SubagentDetail = dynamic(() => import("./subagent-detail").then((m) => m.SubagentDetail));
const SubagentSwipeRow = dynamic(() =>
  import("./subagent-swipe-row").then((m) => m.SubagentSwipeRow)
);

import { glass } from "@/components/design-system/primitives";
import { FeatureTip } from "@/components/onboarding/feature-tip";
import { KeyboardShortcutKbd } from "@/components/onboarding/keyboard-shortcut-kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/third-party/ui/tooltip";
import { useIsApplePlatform } from "@/hooks/use-onboarding";
import { useVoiceSessionOptional } from "@/components/voice/voice-session-provider";
import {
  isArcadiaSubagentRunning,
  MULTITASK_DASHBOARD_WIDE_MIN_PX,
  MULTITASK_DESKTOP_GUTTER_PX,
  MULTITASK_DESKTOP_PAD_TOP_PX,
} from "@/lib/arcadia/multitask/layout-mode";
import {
  multitaskShortcutAction,
  resolveMultitaskPanelShares,
} from "@/lib/arcadia/multitask/panel-layout";
import { resolveSpeakBarPhase } from "@/lib/arcadia/multitask/speak-session";
import { cn } from "@/lib/utils";

type MultitaskDashboardProps = {
  children: ReactNode;
  /**
   * When false, render only the chat slot (same tree path) so toggling multitask
   * does not remount Arcadia Chat / CoreInput.
   */
  enabled?: boolean;
};

/**
 * User-toggled multiagent layout.
 *
 * Condensed (&lt; {@link MULTITASK_DASHBOARD_WIDE_MIN_PX}): chat keeps the full page so CoreInput
 * stays where it is in plain Arcadia, and subagents ride a swipe row just above the composer.
 * With chat hidden, the board fills the space above the same composer. Wide: chat beside board
 * with fixed shares, Ctrl+Q/W panel slides, scroll eye-line pin.
 */
export function MultitaskDashboard({ children, enabled = true }: MultitaskDashboardProps) {
  const router = useRouter();
  const voice = useVoiceSessionOptional();
  const reduceMotion = useReducedMotion();
  const viewport = useMultitaskCondensed();
  const condensed = viewport === true;
  const prerender = viewport === null;
  const {
    agents,
    orchestratorThreadId,
    viewingSubagentId,
    selected,
    selectedId,
    liveSpeakAgentId,
    speakBinding,
    closingSpeakAgentId,
    chatOpen,
    setChatOpen,
    shellOpen,
    setShellOpen,
    selectAgent,
    speakTo,
    endSpeak,
    sendTarget,
    setSendTarget,
    toggleBlockedReason,
  } = useArcadiaMultitask();

  const [chatMeasurePx, setChatMeasurePx] = useState<number | null>(null);
  const [boardMeasurePx, setBoardMeasurePx] = useState<number | null>(null);

  const chatViewportRef = useRef<HTMLDivElement | null>(null);
  const boardScrollRef = useRef<HTMLDivElement | null>(null);
  const chatMeasureRef = useRef<HTMLDivElement | null>(null);
  const boardMeasureRef = useRef<HTMLDivElement | null>(null);
  const measureUnlockTimer = useRef<number | null>(null);

  const speakDisabled = !voice;
  const cardVoiceId = speakBinding?.fromRoster ? null : liveSpeakAgentId;
  const visibleAgents = useVisibleSubagents(agents, [
    viewingSubagentId,
    selectedId,
    cardVoiceId,
    closingSpeakAgentId,
    sendTarget.kind === "subagent" ? sendTarget.agentId : null,
  ]);
  const runningCount = agents.filter(isArcadiaSubagentRunning).length;
  const voicePhase = voice?.phase ?? "idle";
  const voiceConnecting = Boolean(voice?.connecting);
  const voiceConnected = Boolean(voice?.connected);
  const voicePaused = Boolean(voice?.paused);
  const voiceError = voice?.error ?? null;
  const startedAt = voice?.startedAt ?? null;
  const localStream = voice?.localStream ?? null;
  const remoteStream = voice?.remoteStream ?? null;
  // An open but empty board is a blank column — keep chat full-width until there is something to show.
  const hasBoardContent = visibleAgents.length > 0 || selected != null;

  const shares = useMemo(
    () =>
      resolveMultitaskPanelShares({
        chatOpen,
        boardOpen: shellOpen && hasBoardContent,
      }),
    [chatOpen, hasBoardContent, shellOpen]
  );

  const freezeReadingMeasures = useCallback(() => {
    const chatW = chatMeasureRef.current?.offsetWidth;
    const boardW = boardMeasureRef.current?.offsetWidth;

    if (chatW && chatW > 0) setChatMeasurePx(chatW);
    if (boardW && boardW > 0) setBoardMeasurePx(boardW);

    if (measureUnlockTimer.current != null) {
      window.clearTimeout(measureUnlockTimer.current);
    }

    const unlockMs = reduceMotion
      ? 0
      : Math.max(MULTITASK_PANEL_ENTER_MS, MULTITASK_PANEL_WIDTH_MS) + 40;

    measureUnlockTimer.current = window.setTimeout(() => {
      setChatMeasurePx(null);
      setBoardMeasurePx(null);
      measureUnlockTimer.current = null;
    }, unlockMs);
  }, [reduceMotion]);

  const runPanelChange = useCallback(
    (apply: () => void, durationMs: number) => {
      freezeReadingMeasures();
      const chatScrollEl =
        chatViewportRef.current?.querySelector<HTMLElement>(".conversation-scroll") ?? null;

      runAnchoredLayoutChange({
        scrollEls: [chatScrollEl, boardScrollRef.current],
        durationMs: reduceMotion ? 0 : durationMs,
        reducedMotion: !!reduceMotion,
        apply,
      });
    },
    [freezeReadingMeasures, reduceMotion]
  );

  const toggleChat = useCallback(() => {
    const next = !chatOpen;
    const duration = reduceMotion ? 0 : next ? MULTITASK_PANEL_ENTER_MS : MULTITASK_PANEL_EXIT_MS;

    runPanelChange(() => setChatOpen(next), duration);
  }, [chatOpen, reduceMotion, runPanelChange, setChatOpen]);

  const toggleBoard = useCallback(() => {
    const next = !shellOpen;
    const duration = reduceMotion ? 0 : next ? MULTITASK_PANEL_ENTER_MS : MULTITASK_PANEL_EXIT_MS;

    runPanelChange(() => setShellOpen(next), duration);
  }, [reduceMotion, runPanelChange, setShellOpen, shellOpen]);

  useEffect(() => {
    if (!enabled) return;

    const onKeyDown = (event: KeyboardEvent) => {
      const action = multitaskShortcutAction(event);

      if (!action) return;

      event.preventDefault();
      event.stopPropagation();

      if (action === "toggle-chat") toggleChat();
      else toggleBoard();
    };

    window.addEventListener("keydown", onKeyDown, true);

    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [enabled, toggleBoard, toggleChat]);

  useEffect(() => {
    return () => {
      if (measureUnlockTimer.current != null) {
        window.clearTimeout(measureUnlockTimer.current);
      }
    };
  }, []);

  const panelTransition = reduceMotion
    ? { duration: 0 }
    : {
        duration: MULTITASK_PANEL_ENTER_MS / 1000,
        ease: MULTITASK_PANEL_EASE,
      };

  const exitTransition = reduceMotion
    ? { duration: 0 }
    : {
        duration: MULTITASK_PANEL_EXIT_MS / 1000,
        ease: MULTITASK_PANEL_EASE,
      };

  const bothOpen = chatOpen && shellOpen;
  const wideSplit = bothOpen && hasBoardContent;
  const mobileAgentsActive = enabled && condensed && !chatOpen;
  // On a phone the header floats over the transcript on glass, so messages scroll under it; the
  // chat clears it with --arcadia-header-height. The Agents board has no transcript, so it stays in flow.
  const headerOverlay = enabled && condensed && chatOpen;
  const pendingViewport = enabled && prerender && chatOpen;
  const { rootRef, headerRef } = useMultitaskHeaderInset(headerOverlay);
  // Condensed with chat open: the board becomes the swipe row above CoreInput.
  const swipeRowActive = enabled && condensed && bothOpen && hasBoardContent;
  // Agents-only (chat hidden) still mounts the board so the tab is not a dead end when idle.
  const boardPanelOpen = shellOpen && !swipeRowActive && (hasBoardContent || !chatOpen);
  const speakVoiceConnected = voiceConnected || voicePaused;
  const speakPhaseFor = (agentId: string) =>
    resolveSpeakBarPhase({
      agentId,
      liveAgentId: cardVoiceId,
      closingAgentId: closingSpeakAgentId,
      voiceConnecting,
      voiceConnected: speakVoiceConnected,
    });
  const voiceStateFor = (agentId: string) =>
    resolveAgentVoiceState({
      agentId,
      liveAgentId: liveSpeakAgentId,
      voiceConnecting,
      voiceConnected,
      voicePaused,
      voiceError,
      voicePhase,
    });
  const orchestratorHref = `/sandbox/arcadia/${orchestratorThreadId}`;
  const resumeVoice = () => voice?.resume();
  const toggleAgentVoice = (agentId: string) => {
    const action = agentVoiceToggleAction(voiceStateFor(agentId));

    if (action === "resume") resumeVoice();
    else if (action === "end") endSpeak();
    else void speakTo(agentId, "roster");
  };
  // Clicking the active subagent leaves it: unselect and hand the composer back to the orchestrator.
  const returnToOrchestrator = () => {
    selectAgent(null);
    setSendTarget({ kind: "orchestrator" });
  };
  // Switching chats from the header replaces the history entry, like the cards do.
  const switchChat = (target: ArcadiaMultitaskSendTarget) => {
    if (target.kind === "orchestrator") {
      returnToOrchestrator();
      router.replace(orchestratorHref);

      return;
    }

    const agent = agents.find((candidate) => candidate.id === target.agentId);

    selectAgent(target.agentId);
    if (agent?.threadId) router.replace(`/sandbox/arcadia/${agent.threadId}`);
  };
  // The chat on screen, read from the URL: it moves as soon as the navigation commits, ahead of the
  // page's server data, so the header does not show the previous chat while the new one loads.
  const slug = useParams<{ slug?: string }>()?.slug;
  const viewingNowId = !slug
    ? viewingSubagentId
    : slug === orchestratorThreadId
      ? null
      : (agents.find((agent) => agent.threadId === slug)?.id ?? viewingSubagentId);
  const targetedAgentId = sendTarget.kind === "subagent" ? sendTarget.agentId : null;
  const swipeRow = swipeRowActive ? (
    <SubagentSwipeRow
      agents={visibleAgents}
      collapsible
      speakDisabled={speakDisabled}
      speakPhaseFor={speakPhaseFor}
      orchestratorHref={orchestratorHref}
      targetedAgentId={viewingSubagentId ? null : targetedAgentId}
      viewingAgentId={viewingSubagentId}
      onReturn={returnToOrchestrator}
      onEndSpeak={endSpeak}
      onSpeakTo={(agentId) => void speakTo(agentId)}
      onTarget={(agentId) =>
        setSendTarget(
          targetedAgentId === agentId ? { kind: "orchestrator" } : { kind: "subagent", agentId }
        )
      }
    />
  ) : null;
  const wideGridStyle: CSSProperties = wideSplit
    ? {
        gridTemplateColumns: `minmax(0, ${shares.chat}fr) minmax(0, ${shares.board}fr)`,
        gap: MULTITASK_DESKTOP_GUTTER_PX,
        transition: reduceMotion
          ? undefined
          : `grid-template-columns ${MULTITASK_PANEL_WIDTH_MS}ms cubic-bezier(${MULTITASK_PANEL_EASE.join(",")})`,
      }
    : {
        gridTemplateColumns: "minmax(0, 1fr)",
        gap: 0,
      };

  /**
   * Chat slot stays at a fixed tree path whether dashboard chrome is on or Ctrl+Q
   * hides the panel — remounting would race blank-chat auto-delete and reset useChat.
   */
  const chatSlot = (
    <div
      ref={chatMeasureRef}
      className={cn(
        "relative min-h-0",
        !mobileAgentsActive && "h-full [&_[data-arcadia-chat-root]]:h-full",
        !enabled && "w-full"
      )}
      data-multitask-scroll-anchor="orchestrator-thread"
      style={
        enabled && chatMeasurePx != null
          ? { width: chatMeasurePx, maxWidth: "100%", marginInline: "auto" }
          : undefined
      }
    >
      <MultitaskComposerSlotProvider slot={swipeRow} conversationHidden={mobileAgentsActive}>
        {children}
      </MultitaskComposerSlotProvider>
    </div>
  );

  return (
    <div
      ref={rootRef}
      className={cn(
        "h-full min-h-0 w-full",
        enabled && "relative flex flex-col overflow-x-hidden",
        // Before hydration reserve the phone overlay. On desktop the header is already in flow.
        pendingViewport && "max-lg:pt-0! lg:[--arcadia-header-height:initial]!"
      )}
      data-multitask-enabled={enabled ? "true" : "false"}
      style={
        enabled
          ? ({
              ["--multitask-wide-min" as string]: `${MULTITASK_DASHBOARD_WIDE_MIN_PX}px`,
              ["--multitask-pad-top" as string]: condensed
                ? "var(--spacing)"
                : `${MULTITASK_DESKTOP_PAD_TOP_PX}px`,
              ["--multitask-gutter" as string]: `${MULTITASK_DESKTOP_GUTTER_PX}px`,
              [MULTITASK_HEADER_HEIGHT_VAR as string]: multitaskHeaderInsetInitial(
                headerOverlay || pendingViewport
              ),
              // A floating header carries the clearance itself, so the root adds none.
              paddingTop: headerOverlay
                ? undefined
                : "max(var(--multitask-pad-top), env(safe-area-inset-top, 0px))",
            } as CSSProperties)
          : undefined
      }
    >
      {enabled ? <MultitaskSidebarGate dashboardOpen /> : null}

      {enabled ? (
        <header
          ref={headerRef}
          className={cn(
            "relative flex w-full shrink-0 items-center justify-between gap-2 px-2 sm:px-4",
            !hasBoardContent && "mx-auto max-w-5xl",
            condensed ? "pb-0" : "pb-3",
            // Reserve the floating phone header before matchMedia can distinguish
            // it from the in-flow desktop toolbar. Never push chat down for one paint.
            pendingViewport &&
              "max-lg:absolute max-lg:inset-x-0 max-lg:top-0 max-lg:z-20 max-lg:max-w-none max-lg:pb-1 max-lg:pt-[max(var(--spacing),var(--workspace-chrome-top))]",
            headerOverlay &&
              cn(glass({ border: "none" }), "absolute inset-x-0 top-0 z-20 max-w-none pb-1")
          )}
          style={
            headerOverlay
              ? { paddingTop: "max(var(--multitask-pad-top), var(--workspace-chrome-top))" }
              : undefined
          }
        >
          {pendingViewport && (
            <div
              aria-hidden
              className={cn(glass({ border: "none" }), "absolute inset-0 -z-10 lg:hidden")}
            />
          )}
          <FeatureTip
            id="arcadia-multiagent"
            showWhen={!viewingNowId && !voiceConnecting && !voiceConnected}
          >
            <div
              className={cn(
                // The lazy recipient picker includes a size-14 voice mark with p-1.
                "min-h-16 min-w-0 flex-1 select-none",
                // One line on a phone: the running count sits beside the name, not under it.
                condensed && "flex items-center gap-inline-sm"
              )}
            >
              <SendTargetPicker
                agents={agents}
                sendTarget={viewingNowId ? { kind: "subagent", agentId: viewingNowId } : sendTarget}
                voice={{
                  stateFor: voiceStateFor,
                  disabledFor: (agentId) => speakDisabled && voiceStateFor(agentId) === "idle",
                  onToggle: toggleAgentVoice,
                }}
                onChange={viewingNowId ? switchChat : setSendTarget}
              />
              {runningCount > 0 ? (
                <p
                  className={cn(
                    "select-none truncate text-xs text-muted-foreground",
                    condensed ? "shrink-0" : "ps-2"
                  )}
                >
                  {runningCount} running
                </p>
              ) : null}
              {toggleBlockedReason ? (
                <p className="mt-0.5 text-[11px] text-amber-800 dark:text-amber-200">
                  {toggleBlockedReason}
                </p>
              ) : null}
            </div>
          </FeatureTip>
          <div className="flex shrink-0 items-center justify-end gap-2">
            {condensed || prerender ? (
              <div
                aria-label="Multiagent view"
                className={cn(glass({ border: "none" }), "flex select-none rounded-full lg:hidden")}
                role="group"
              >
                <button
                  aria-pressed={chatOpen}
                  className={cn(
                    "inline-flex min-h-10 items-center justify-center rounded-full px-3 text-xs organic-focus organic-lumen-interactive",
                    chatOpen
                      ? "bg-background-secondary font-medium text-foreground"
                      : "text-muted-foreground"
                  )}
                  type="button"
                  onClick={() =>
                    runPanelChange(() => {
                      setChatOpen(true);
                      setShellOpen(true);
                    }, 0)
                  }
                >
                  <MessageSquare aria-hidden className="size-4 sm:hidden" />
                  <span className="sr-only sm:not-sr-only">Chat</span>
                </button>
                <button
                  aria-pressed={!chatOpen}
                  className={cn(
                    "inline-flex min-h-10 items-center justify-center rounded-full px-3 text-xs organic-focus organic-lumen-interactive",
                    !chatOpen
                      ? "bg-background-secondary font-medium text-foreground"
                      : "text-muted-foreground"
                  )}
                  type="button"
                  onClick={() =>
                    runPanelChange(() => {
                      setChatOpen(false);
                      setShellOpen(true);
                    }, 0)
                  }
                >
                  <Layers3 aria-hidden className="size-4 sm:hidden" />
                  <span className="sr-only sm:not-sr-only">Agents</span>
                </button>
              </div>
            ) : null}
            {!condensed && (
              <div className="hidden lg:contents">
                <PanelToggle open={chatOpen} panel="chat" shortcutKey="Q" onClick={toggleChat}>
                  <MessageSquare aria-hidden className="size-3.5" />
                </PanelToggle>
                <PanelToggle open={shellOpen} panel="board" shortcutKey="W" onClick={toggleBoard}>
                  <Layers3 aria-hidden className="size-3.5" />
                </PanelToggle>
              </div>
            )}
          </div>
        </header>
      ) : null}

      <div
        className={cn(
          enabled
            ? cn(
                "flex min-h-0 flex-1 flex-col overflow-hidden gap-3",
                "lg:grid lg:grid-rows-[minmax(0,1fr)] lg:transition-[grid-template-columns] lg:duration-200"
              )
            : "h-full min-h-0"
        )}
        style={enabled ? wideGridStyle : undefined}
      >
        <section
          aria-hidden={enabled && !chatOpen && !mobileAgentsActive ? true : undefined}
          aria-label={
            enabled ? (mobileAgentsActive ? "Message composer" : "Orchestrator chat") : undefined
          }
          className={cn(
            enabled
              ? cn(
                  "flex min-h-0 flex-col overflow-hidden",
                  mobileAgentsActive ? "order-last shrink-0" : "flex-1",
                  "lg:min-w-0",
                  !chatOpen && !mobileAgentsActive && "hidden"
                )
              : "h-full min-h-0"
          )}
        >
          {/*
            Reading column measure freezes during width/slide so text does not reflow
            under the eye-line. Extra pane width becomes gutter, not a moving column.
            Arcadia's Conversation owns scrolling inside this bounded viewport.
          */}
          <div
            ref={chatViewportRef}
            className={cn(
              enabled ? "relative min-h-0 overflow-hidden" : "h-full min-h-0",
              enabled && !mobileAgentsActive && "flex-1"
            )}
          >
            {chatSlot}
          </div>
        </section>

        {enabled ? (
          <AnimatePresence initial={false} mode="popLayout">
            {boardPanelOpen ? (
              <motion.section
                key="subagent-board"
                animate={{ x: 0, opacity: 1 }}
                aria-label="Subagent board"
                className="min-h-0 flex-1 overflow-hidden px-2 lg:min-w-0 lg:h-full lg:pl-0"
                exit={{
                  x: reduceMotion ? 0 : "12%",
                  opacity: 0,
                  transition: exitTransition,
                }}
                initial={{ x: reduceMotion ? 0 : "12%", opacity: 0 }}
                transition={panelTransition}
              >
                <div
                  ref={boardScrollRef}
                  className="h-full min-h-0 overflow-y-auto overscroll-contain px-inset-lg pt-inset-lg"
                >
                  <div
                    ref={boardMeasureRef}
                    className="space-y-4 pb-inset-lg"
                    data-multitask-scroll-anchor="subagent-board"
                    style={
                      boardMeasurePx != null
                        ? { width: boardMeasurePx, maxWidth: "100%", marginInline: "auto" }
                        : undefined
                    }
                  >
                    {visibleAgents.map((agent) => {
                      const speakPhase = resolveSpeakBarPhase({
                        agentId: agent.id,
                        liveAgentId: cardVoiceId,
                        closingAgentId: closingSpeakAgentId,
                        voiceConnecting,
                        voiceConnected,
                      });

                      return (
                        <SubagentCard
                          key={agent.id}
                          agent={agent}
                          localStream={cardVoiceId === agent.id ? localStream : null}
                          remoteStream={cardVoiceId === agent.id ? remoteStream : null}
                          selected={selectedId === agent.id}
                          speakDisabled={speakDisabled && speakPhase === "idle"}
                          speakPhase={speakPhase}
                          startedAt={cardVoiceId === agent.id ? startedAt : null}
                          voicePhase={voicePhase}
                          onEndSpeak={endSpeak}
                          returnHref={viewingSubagentId === agent.id ? orchestratorHref : undefined}
                          onReturn={returnToOrchestrator}
                          onSelect={() =>
                            selectedId === agent.id ? returnToOrchestrator() : selectAgent(agent.id)
                          }
                          onSpeakTo={() => void speakTo(agent.id)}
                        />
                      );
                    })}
                    {selected ? (
                      <SubagentDetail
                        agent={selected}
                        localStream={cardVoiceId === selected.id ? localStream : null}
                        remoteStream={cardVoiceId === selected.id ? remoteStream : null}
                        speakDisabled={
                          speakDisabled &&
                          resolveSpeakBarPhase({
                            agentId: selected.id,
                            liveAgentId: cardVoiceId,
                            closingAgentId: closingSpeakAgentId,
                            voiceConnecting,
                            voiceConnected,
                          }) === "idle"
                        }
                        speakPhase={resolveSpeakBarPhase({
                          agentId: selected.id,
                          liveAgentId: cardVoiceId,
                          closingAgentId: closingSpeakAgentId,
                          voiceConnecting,
                          voiceConnected,
                        })}
                        startedAt={cardVoiceId === selected.id ? startedAt : null}
                        voicePhase={voicePhase}
                        onClose={() => selectAgent(null)}
                        onEndSpeak={endSpeak}
                        onSpeakTo={() => void speakTo(selected.id)}
                      />
                    ) : null}
                  </div>
                </div>
              </motion.section>
            ) : null}
          </AnimatePresence>
        ) : null}
      </div>
    </div>
  );
}

function PanelToggle({
  open,
  panel,
  shortcutKey,
  onClick,
  children,
}: {
  open: boolean;
  panel: "chat" | "board";
  shortcutKey: "Q" | "W";
  onClick: () => void;
  children: ReactNode;
}) {
  const label = `${open ? "Hide" : "Show"} ${panel}`;
  const apple = useIsApplePlatform();

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-expanded={open}
          aria-keyshortcuts={apple ? `Control+${shortcutKey}` : undefined}
          className={cn(
            glass({ tone: "brown", opaque: true }),
            "inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border/60 px-2.5 text-xs font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
          )}
          type="button"
          onClick={onClick}
        >
          {children}
          {label}
        </button>
      </TooltipTrigger>
      <TooltipContent
        className={cn(
          glass({ opaque: true }),
          "border border-border/50 text-foreground [&>svg:last-of-type]:hidden"
        )}
        side="bottom"
        sideOffset={6}
      >
        <span className="flex items-center gap-2">
          {label}
          {apple ? (
            <span className="inline-flex items-center gap-1">
              <KeyboardShortcutKbd>Ctrl</KeyboardShortcutKbd>
              <KeyboardShortcutKbd>{shortcutKey}</KeyboardShortcutKbd>
            </span>
          ) : null}
        </span>
      </TooltipContent>
    </Tooltip>
  );
}
