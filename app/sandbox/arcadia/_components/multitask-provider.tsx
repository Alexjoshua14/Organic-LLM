"use client";

import type { ArcadiaMultitaskSpeakBinding } from "@/lib/arcadia/multitask/types";
import type { ArcadiaSubagent } from "@/lib/arcadia/multitask/types";
import type {
  ArcadiaMultitaskLayoutMode,
  ArcadiaMultitaskSendTarget,
} from "@/lib/arcadia/multitask/layout-mode";
import type { MultitaskInboundDispatch } from "@/lib/schemas/thought-routing";
import type { WorkerAwarenessEvent } from "@/lib/schemas/subagent-runtime";
import type { UIMessage } from "ai";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { SPEAK_BAR_HANDOFF_CLOSING_MS } from "./subagent-speak-bar-timing";

import { useVoiceSessionOptional } from "@/components/voice/voice-session-provider";
import { getSettings } from "@/lib/user-settings";
import { useBackgroundProbe } from "@/hooks/use-background-probe";
import {
  diffBoardForSpeak,
  mergeSubagentBoard,
  SUBAGENT_BOARD_POLL_ACTIVE_MS,
  SUBAGENT_BOARD_POLL_IDLE_MS,
  type SubagentBoardPayload,
} from "@/lib/arcadia/multitask/board-sync";
import { createDemoSubagents } from "@/lib/arcadia/multitask/demo-roster";
import {
  applyAssignedGoalsToRoster,
  applyWorkerAwarenessToSubagent,
} from "@/lib/arcadia/multitask/apply-awareness";
import { subagentToSpeakSeed } from "@/lib/arcadia/multitask/format-seed";
import {
  ARCADIA_ORCHESTRATOR_SPEAK_ID,
  isOrchestratorSpeakId,
  orchestratorToSpeakSeed,
} from "@/lib/arcadia/multitask/orchestrator-speak";
import {
  canToggleArcadiaMultitaskView,
  DEFAULT_MULTITASK_SEND_TARGET,
  MULTITASK_VIEW_POLL_MS,
  MULTITASK_VIEW_POLL_IDLE_MS,
  resolveArcadiaMultitaskLayoutMode,
} from "@/lib/arcadia/multitask/layout-mode";
import { planSpeakHandoff, resolveLiveSpeakAgentId } from "@/lib/arcadia/multitask/speak-session";
import {
  MULTITASK_VIEW_BROADCAST_CHANNEL,
  multitaskViewStorageKey,
  parseMultitaskViewStored,
  writeMultitaskViewLocal,
  type MultitaskViewSyncPayload,
} from "@/lib/arcadia/multitask/view-sync";

type HeartbeatNoticeListener = (message: UIMessage) => void;

type ArcadiaMultitaskValue = {
  /** Thread on screen — the orchestrator's or one subagent's. */
  threadId: string;
  /** Orchestrator that owns the board; equals `threadId` unless a subagent thread is open. */
  orchestratorThreadId: string;
  /** Set when the open thread is a subagent's own thread. */
  viewingSubagentId: string | null;
  agents: ArcadiaSubagent[];
  hasSubagentThreads: boolean;
  selectedId: string | null;
  selected: ArcadiaSubagent | null;
  speakBinding: ArcadiaMultitaskSpeakBinding | null;
  /** Previous live agent during a brief handoff exit animation. */
  closingSpeakAgentId: string | null;
  /** Agent id owning connecting/live Speak (at most one). */
  liveSpeakAgentId: string | null;
  /** Orchestrator chat panel (Ctrl+Q). */
  chatOpen: boolean;
  setChatOpen: (open: boolean) => void;
  /** Subagent board / thread panel (Ctrl+W). */
  shellOpen: boolean;
  setShellOpen: (open: boolean) => void;
  selectAgent: (id: string | null) => void;
  speakTo: (agentId: string, source?: "card" | "roster") => Promise<void>;
  /** Two-way Realtime voice with the orchestrator in this thread (COA-241). */
  speakToOrchestrator: () => Promise<void>;
  endSpeak: () => void;
  /** Apply live worker awareness from the chat stream onto roster cards. */
  applyAwarenessEvent: (event: WorkerAwarenessEvent) => void;
  /** Adopt assigned goals from orchestrator dispatch onto matching roster slots. */
  applyInboundDispatch: (dispatch: MultitaskInboundDispatch) => void;
  /** Re-read subagent threads now (after a send, or a heartbeat). */
  refreshBoard: () => void;
  /** Jev heartbeat system messages posted into the orchestrator's thread. */
  subscribeHeartbeatNotices: (listener: HeartbeatNoticeListener) => () => void;
  layoutMode: ArcadiaMultitaskLayoutMode;
  multitaskViewEnabled: boolean;
  /** Attempt to flip the per-thread multitask view. No-op / false when streaming. */
  toggleMultitaskView: () => Promise<boolean>;
  toggleBlockedReason: string | null;
  sendTarget: ArcadiaMultitaskSendTarget;
  setSendTarget: (next: ArcadiaMultitaskSendTarget) => void;
};

/** Long enough to read the notice twice; short enough not to linger over the toggle. */
const TOGGLE_BLOCKED_NOTICE_MS = 4000;
/** Only leaving Multiagent is refused mid-stream; entering has nothing in flight to disturb. */
const TOGGLE_BLOCKED_STREAMING = "Wait until this thread finishes streaming to leave Multiagent.";

const ArcadiaMultitaskContext = createContext<ArcadiaMultitaskValue | null>(null);

type ProviderProps = {
  threadId: string;
  /** Parent orchestrator when `threadId` is a subagent thread. */
  orchestratorThreadId?: string;
  /** Roster slot of the subagent whose thread is open, if any. */
  viewingSubagentId?: string | null;
  /** Server-hydrated flag when available; default off. */
  initialMultitaskView?: boolean;
  /** Owned-thread metadata; undefined preserves discovery if the server read failed. */
  initialHasSubagentThreads?: boolean;
  /**
   * The thread page has not reported its server-read context yet (the persistent host's first
   * render). Network discovery and polling wait for it, so a thread the server knows has no
   * workers never asks.
   */
  awaitingThread?: boolean;
  children: ReactNode;
};

/**
 * Owns the sandbox multitask roster, per-thread view toggle, and Speak bridges.
 */
export function ArcadiaMultitaskProvider({
  threadId,
  orchestratorThreadId: orchestratorThreadIdProp,
  viewingSubagentId = null,
  initialMultitaskView = false,
  initialHasSubagentThreads,
  awaitingThread = false,
  children,
}: ProviderProps) {
  // The board, view flag, and heartbeat all belong to the orchestrator, so a subagent thread
  // shows its siblings and keeps the dashboard the user had open.
  const orchestratorThreadId = orchestratorThreadIdProp ?? threadId;
  const voice = useVoiceSessionOptional();
  const [agents, setAgents] = useState<ArcadiaSubagent[]>(() => createDemoSubagents());
  const [selectedId, setSelectedId] = useState<string | null>(viewingSubagentId);
  const heartbeatListenersRef = useRef(new Set<HeartbeatNoticeListener>());
  const boardRefreshRef = useRef<() => void>(() => undefined);
  const [chatOpen, setChatOpen] = useState(true);
  const [shellOpen, setShellOpen] = useState(true);
  const [speakBinding, setSpeakBinding] = useState<ArcadiaMultitaskSpeakBinding | null>(null);
  const [closingSpeakAgentId, setClosingSpeakAgentId] = useState<string | null>(null);
  const [sendTarget, setSendTarget] = useState<ArcadiaMultitaskSendTarget>(
    DEFAULT_MULTITASK_SEND_TARGET
  );
  const closingTimerRef = useRef<number | null>(null);
  const speakGeneration = useRef(0);
  const [startingCall, setStartingCall] = useState(false);
  const [multitaskViewEnabled, setMultitaskViewEnabled] = useState(initialMultitaskView);
  const [workerPresence, setWorkerPresence] = useState<boolean | null>(
    initialHasSubagentThreads ?? null
  );
  const [boardRequested, setBoardRequested] = useState(false);
  const [toggleBlockedReason, setToggleBlockedReasonState] = useState<string | null>(null);
  const toggleBlockedTimerRef = useRef<number | null>(null);
  const speakBindingRef = useRef(speakBinding);
  const voiceRef = useRef(voice);
  const agentsRef = useRef(agents);
  const enabledRef = useRef(multitaskViewEnabled);
  const viewRevisionRef = useRef(0);
  const viewTogglePendingRef = useRef(false);
  const viewHydratedRef = useRef(initialHasSubagentThreads !== undefined);
  const hasSubagentThreads = workerPresence === true || agents.some((a) => Boolean(a.threadId));
  const boardPollingEnabled =
    !awaitingThread &&
    (multitaskViewEnabled || hasSubagentThreads || workerPresence === null || boardRequested);
  const boardPollingEnabledRef = useRef(boardPollingEnabled);

  speakBindingRef.current = speakBinding;
  voiceRef.current = voice;
  agentsRef.current = agents;
  enabledRef.current = multitaskViewEnabled;

  // The notice only needs to be read once, so it clears itself; a retry restarts the clock.
  const setToggleBlockedReason = useCallback((reason: string | null) => {
    if (toggleBlockedTimerRef.current !== null) {
      window.clearTimeout(toggleBlockedTimerRef.current);
      toggleBlockedTimerRef.current = null;
    }

    setToggleBlockedReasonState(reason);

    if (reason !== null) {
      toggleBlockedTimerRef.current = window.setTimeout(() => {
        toggleBlockedTimerRef.current = null;
        setToggleBlockedReasonState(null);
      }, TOGGLE_BLOCKED_NOTICE_MS);
    }
  }, []);

  useEffect(
    () => () => {
      if (toggleBlockedTimerRef.current !== null) {
        window.clearTimeout(toggleBlockedTimerRef.current);
      }
    },
    []
  );
  boardPollingEnabledRef.current = boardPollingEnabled;

  const selected = useMemo(
    () => agents.find((a) => a.id === selectedId) ?? null,
    [agents, selectedId]
  );

  const layoutMode = useMemo(
    () => resolveArcadiaMultitaskLayoutMode(multitaskViewEnabled),
    [multitaskViewEnabled]
  );

  const applyEnabled = useCallback((enabled: boolean) => {
    viewRevisionRef.current += 1;
    enabledRef.current = enabled;
    setMultitaskViewEnabled(enabled);
  }, []);

  // A different orchestrator is a different board: start it clean. The host stays mounted, so
  // this replaces a remount. A live Speak call is not tied to a board and keeps running.
  const boardOwnerRef = useRef(orchestratorThreadId);

  useEffect(() => {
    if (boardOwnerRef.current === orchestratorThreadId) return;
    boardOwnerRef.current = orchestratorThreadId;
    // Keep global audio alive, but don't feed another board's updates into the old call.
    speakGeneration.current++;
    speakBindingRef.current = null;
    setSpeakBinding(null);
    setStartingCall(false);
    setAgents(createDemoSubagents());
    setSendTarget(DEFAULT_MULTITASK_SEND_TARGET);
    setBoardRequested(false);
    setToggleBlockedReason(null);
  }, [orchestratorThreadId, setToggleBlockedReason]);

  // The host stays mounted across thread switches, so the viewed subagent and the server-read
  // view and worker flags can arrive or change after mount. Adopt them when they do, before
  // paint, so a thread whose view differs from the host's first guess never shows the wrong mode.
  const seededRef = useRef({
    awaiting: awaitingThread,
    orchestrator: orchestratorThreadId,
    viewing: viewingSubagentId,
    view: initialMultitaskView,
    workers: initialHasSubagentThreads,
  });

  useLayoutEffect(() => {
    const seeded = seededRef.current;

    seededRef.current = {
      awaiting: awaitingThread,
      orchestrator: orchestratorThreadId,
      viewing: viewingSubagentId,
      view: initialMultitaskView,
      workers: initialHasSubagentThreads,
    };

    if (awaitingThread) return;

    if (seeded.viewing !== viewingSubagentId) setSelectedId(viewingSubagentId);

    if (initialHasSubagentThreads !== undefined && seeded.workers !== initialHasSubagentThreads) {
      viewHydratedRef.current = true;
      setWorkerPresence(initialHasSubagentThreads);
    }

    // The server's per-thread value is the truth when a thread arrives; later renders of the same
    // thread keep whatever the user toggled since.
    if (
      seeded.awaiting ||
      seeded.orchestrator !== orchestratorThreadId ||
      seeded.view !== initialMultitaskView
    ) {
      if (initialHasSubagentThreads !== undefined) viewHydratedRef.current = true;
      applyEnabled(initialMultitaskView);
    }
  }, [
    awaitingThread,
    orchestratorThreadId,
    viewingSubagentId,
    initialMultitaskView,
    initialHasSubagentThreads,
    applyEnabled,
  ]);

  // The first client render must match the server; restore the local view after hydration.
  useEffect(() => {
    if (awaitingThread || initialHasSubagentThreads !== undefined) return;
    try {
      const cached = parseMultitaskViewStored(
        window.localStorage.getItem(multitaskViewStorageKey(orchestratorThreadId))
      );

      if (cached?.threadId === orchestratorThreadId) applyEnabled(cached.enabled);
    } catch {
      /* private mode — use the server value */
    }
  }, [orchestratorThreadId, applyEnabled, initialHasSubagentThreads, awaitingThread]);

  // Same-browser tabs: storage + BroadcastChannel.
  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (ev.key !== multitaskViewStorageKey(orchestratorThreadId) || ev.newValue == null) return;
      const parsed = parseMultitaskViewStored(ev.newValue);

      if (parsed && parsed.threadId === orchestratorThreadId) {
        applyEnabled(parsed.enabled);
      }
    };

    window.addEventListener("storage", onStorage);

    let channel: BroadcastChannel | null = null;

    try {
      channel = new BroadcastChannel(MULTITASK_VIEW_BROADCAST_CHANNEL);
      channel.onmessage = (ev: MessageEvent<MultitaskViewSyncPayload>) => {
        const data = ev.data;

        if (data?.threadId === orchestratorThreadId && typeof data.enabled === "boolean") {
          applyEnabled(data.enabled);
        }
      };
    } catch {
      channel = null;
    }

    return () => {
      window.removeEventListener("storage", onStorage);
      channel?.close();
    };
  }, [orchestratorThreadId, applyEnabled, setToggleBlockedReason]);

  // Server-seeded threads need no mount request. Keep cross-device discovery lightweight.
  useEffect(() => {
    if (awaitingThread) return;

    let cancelled = false;
    let inFlight = false;
    let controller: AbortController | null = null;
    let timer: number | null = null;

    const schedule = () => {
      if (cancelled) return;
      if (timer != null) window.clearTimeout(timer);
      timer = window.setTimeout(
        () => void pull(),
        multitaskViewEnabled || hasSubagentThreads
          ? MULTITASK_VIEW_POLL_MS
          : MULTITASK_VIEW_POLL_IDLE_MS
      );
    };

    const pull = async () => {
      if (cancelled || inFlight) return;
      if (viewTogglePendingRef.current || document.visibilityState !== "visible") {
        schedule();

        return;
      }
      if (timer != null) window.clearTimeout(timer);
      inFlight = true;
      controller = new AbortController();
      const revision = viewRevisionRef.current;

      try {
        const res = await fetch(`/api/chat/${orchestratorThreadId}/arcadia/multitask-view`, {
          credentials: "include",
          cache: "no-store",
          signal: controller.signal,
        });

        if (!res.ok || cancelled) return;

        const data = (await res.json()) as {
          enabled?: boolean;
          hasSubagentThreads?: boolean | null;
        };

        // A toggle or another tab changed the view while this older read was in flight.
        if (cancelled || viewTogglePendingRef.current || revision !== viewRevisionRef.current)
          return;
        viewHydratedRef.current = true;
        if (typeof data.hasSubagentThreads === "boolean") {
          setWorkerPresence(data.hasSubagentThreads);
        }

        if (typeof data.enabled === "boolean" && data.enabled !== enabledRef.current) {
          writeMultitaskViewLocal(orchestratorThreadId, data.enabled);
          applyEnabled(data.enabled);
        }
      } catch {
        /* offline — keep local */
      } finally {
        inFlight = false;
        controller = null;
        schedule();
      }
    };

    const onVisible = () => {
      if (document.visibilityState === "visible") void pull();
    };

    if (viewHydratedRef.current) schedule();
    else void pull();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);

    return () => {
      cancelled = true;
      controller?.abort();
      if (timer != null) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [
    orchestratorThreadId,
    applyEnabled,
    multitaskViewEnabled,
    hasSubagentThreads,
    awaitingThread,
  ]);

  const liveSpeakAgentId = useMemo(
    () => resolveLiveSpeakAgentId({ speakBindingAgentId: speakBinding?.agentId }),
    [speakBinding?.agentId]
  );

  // Roster calls leave the global drawer available even when every card is hidden.
  const setSuppressHostBar = voice?.setSuppressHostBar;

  useEffect(() => {
    if (!setSuppressHostBar) return;

    const suppress =
      multitaskViewEnabled &&
      shellOpen &&
      !speakBinding?.fromRoster &&
      liveSpeakAgentId !== null &&
      !isOrchestratorSpeakId(liveSpeakAgentId);

    setSuppressHostBar(suppress);

    return () => setSuppressHostBar(false);
  }, [
    setSuppressHostBar,
    multitaskViewEnabled,
    shellOpen,
    speakBinding?.fromRoster,
    liveSpeakAgentId,
  ]);

  useEffect(() => {
    if (!voice) return;
    // Read the current voice snapshot after the async handoff. The callback that began
    // the call still sees the disconnected state captured before the microphone opened.
    if (!startingCall && !voice.connected && !voice.connecting && !voice.paused && !voice.error) {
      setSpeakBinding(null);
    }
  }, [startingCall, voice]);

  useEffect(() => {
    return () => {
      if (closingTimerRef.current != null) {
        window.clearTimeout(closingTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (sendTarget.kind !== "subagent") return;
    if (!agents.some((a) => a.id === sendTarget.agentId)) {
      setSendTarget(DEFAULT_MULTITASK_SEND_TARGET);
    }
  }, [agents, sendTarget]);

  const pushSpeakUpdate = useCallback(
    async (agent: ArcadiaSubagent, update: { progress: string; milestone?: string }) => {
      const binding = speakBindingRef.current;
      const currentVoice = voiceRef.current;

      if (!currentVoice?.connected || !binding || binding.agentId !== agent.id) return;

      if (update.milestone) {
        await currentVoice.sendSubagentMilestone({
          agentId: agent.id,
          role: agent.role,
          name: agent.name,
          milestone: update.milestone,
          progress: update.progress,
        });
      } else {
        await currentVoice.sendSubagentProgress({
          agentId: agent.id,
          role: agent.role,
          name: agent.name,
          progress: update.progress,
        });
      }
    },
    []
  );

  const applyAwarenessEvent = useCallback(
    (event: WorkerAwarenessEvent) => {
      setAgents((prev) => {
        const next = prev.map((agent) => applyWorkerAwarenessToSubagent(agent, event));
        const updated = next.find((a) => a.id === event.agentId);

        if (updated) {
          if (event.kind === "milestone") {
            void pushSpeakUpdate(updated, {
              progress: updated.progress,
              milestone: event.milestone.label,
            });
          } else if (event.kind === "progress" || event.kind === "completion") {
            void pushSpeakUpdate(updated, { progress: updated.progress });
          } else if (event.kind === "failure") {
            void pushSpeakUpdate(updated, { progress: event.error });
          }
        }

        return next;
      });
    },
    [pushSpeakUpdate]
  );

  const refreshBoard = useCallback(() => {
    if (boardPollingEnabledRef.current) boardRefreshRef.current();
    else setBoardRequested(true);
  }, []);

  const applyInboundDispatch = useCallback(
    (dispatch: MultitaskInboundDispatch) => {
      const goals = dispatch.assignedGoals ?? [];

      if (goals.length === 0) return;
      setAgents((prev) => applyAssignedGoalsToRoster(prev, goals));
      // Goal rows are written before the orchestrator streams, so the board can pick them up now.
      refreshBoard();
    },
    [refreshBoard]
  );

  // Subagents run after the orchestrator's stream closes; their state reaches the board here.
  useEffect(() => {
    if (!boardPollingEnabled) return;
    let cancelled = false;
    let inFlight = false;
    let refreshPending = false;
    let timer: number | null = null;
    let controller: AbortController | null = null;

    const schedule = () => {
      if (cancelled) return;
      if (timer != null) window.clearTimeout(timer);
      const running = agentsRef.current.some((a) => a.status === "working");

      timer = window.setTimeout(
        () => void pull(),
        running ? SUBAGENT_BOARD_POLL_ACTIVE_MS : SUBAGENT_BOARD_POLL_IDLE_MS
      );
    };

    const pull = async () => {
      if (cancelled) return;
      if (inFlight) {
        refreshPending = true;

        return;
      }
      if (document.visibilityState !== "visible") {
        schedule();

        return;
      }

      if (timer != null) {
        window.clearTimeout(timer);
        timer = null;
      }
      inFlight = true;
      controller = new AbortController();

      try {
        const res = await fetch(`/api/chat/${orchestratorThreadId}/arcadia/subagents`, {
          credentials: "include",
          cache: "no-store",
          signal: controller.signal,
        });

        if (res.ok && !cancelled) {
          const payload = (await res.json()) as SubagentBoardPayload;

          if (cancelled) return;
          setWorkerPresence((payload.subagents?.length ?? 0) > 0);
          setBoardRequested(false);

          const prev = agentsRef.current;
          const next = mergeSubagentBoard(prev, payload.subagents ?? []);

          if (next.length !== prev.length || next.some((agent, index) => agent !== prev[index])) {
            agentsRef.current = next;
            setAgents(next);
          }

          for (const update of diffBoardForSpeak(prev, next)) {
            const agent = next.find((a) => a.id === update.agentId);

            if (agent) {
              void pushSpeakUpdate(agent, {
                progress: update.progress,
                milestone: update.milestone,
              });
            }
          }
        }
      } catch {
        /* offline — keep the last board */
      } finally {
        inFlight = false;
        controller = null;
        if (!cancelled) {
          if (refreshPending) {
            refreshPending = false;
            void pull();
          } else {
            schedule();
          }
        }
      }
    };

    boardRefreshRef.current = () => void pull();
    void pull();

    return () => {
      cancelled = true;
      controller?.abort();
      if (timer != null) window.clearTimeout(timer);
      boardRefreshRef.current = () => undefined;
    };
  }, [orchestratorThreadId, pushSpeakUpdate, boardPollingEnabled]);

  const subscribeHeartbeatNotices = useCallback((listener: HeartbeatNoticeListener) => {
    const listeners = heartbeatListenersRef.current;

    listeners.add(listener);

    return () => {
      listeners.delete(listener);
    };
  }, []);

  // Jev heartbeat on the user's Background activity cadence while this thread family is in view.
  useBackgroundProbe({
    key: `subagent-heartbeat:${orchestratorThreadId}`,
    enabled: hasSubagentThreads,
    probe: async () => {
      const res = await fetch(`/api/chat/${orchestratorThreadId}/arcadia/heartbeat`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          preferences: { zeroDataRetention: getSettings().zeroDataRetention, memory: true },
        }),
      });

      if (!res.ok) return;

      const outcome = (await res.json()) as { status: string; message?: UIMessage };

      if (outcome.status === "notable" && outcome.message) {
        for (const listener of heartbeatListenersRef.current) listener(outcome.message);
        boardRefreshRef.current();
      }
    },
  });

  const selectAgent = useCallback((id: string | null) => {
    setSelectedId(id);
    if (id) {
      setSendTarget({ kind: "subagent", agentId: id });
    }
  }, []);

  const endSpeak = useCallback(() => {
    speakGeneration.current++;
    setStartingCall(false);
    void voice?.disconnect();
    setSpeakBinding(null);
  }, [voice]);

  const beginSpeakHandoff = useCallback((nextAgentId: string) => {
    const handoff = planSpeakHandoff({
      liveAgentId: resolveLiveSpeakAgentId({
        speakBindingAgentId: speakBindingRef.current?.agentId,
      }),
      nextAgentId,
    });

    if (handoff.outgoingAgentId) {
      if (closingTimerRef.current != null) {
        window.clearTimeout(closingTimerRef.current);
      }
      setClosingSpeakAgentId(handoff.outgoingAgentId);
      closingTimerRef.current = window.setTimeout(() => {
        setClosingSpeakAgentId(null);
        closingTimerRef.current = null;
      }, SPEAK_BAR_HANDOFF_CLOSING_MS);
    }
  }, []);

  const speakTo = useCallback(
    async (agentId: string, source: "card" | "roster" = "card") => {
      if (!voice) return;

      const orchestrator = isOrchestratorSpeakId(agentId);
      const agent = agentsRef.current.find((candidate) => candidate.id === agentId);

      if (!orchestrator && !agent) return;

      const seed = orchestrator
        ? orchestratorToSpeakSeed({
            threadId: orchestratorThreadId,
            agents: agentsRef.current.map(({ name, role, status }) => ({ name, role, status })),
          })
        : subagentToSpeakSeed(agent!);

      const fromRoster = source === "roster" || orchestrator;
      const generation = ++speakGeneration.current;

      beginSpeakHandoff(agentId);
      if (!fromRoster) {
        setSelectedId(agentId);
        setSendTarget({ kind: "subagent", agentId });
        setShellOpen(true);
      }
      setSpeakBinding({ agentId, sessionStartedAt: Date.now(), fromRoster });
      setStartingCall(true);
      try {
        await voice.speakToSubagent(seed);
      } finally {
        if (generation === speakGeneration.current) setStartingCall(false);
      }
    },
    [voice, beginSpeakHandoff, orchestratorThreadId]
  );

  const speakToOrchestrator = useCallback(
    () => speakTo(ARCADIA_ORCHESTRATOR_SPEAK_ID, "roster"),
    [speakTo]
  );

  const setMultitaskView = useCallback(
    async (next: boolean): Promise<boolean> => {
      if (viewTogglePendingRef.current) return false;
      viewTogglePendingRef.current = true;
      viewRevisionRef.current += 1;
      setToggleBlockedReason(null);

      try {
        let activeStreamId: string | null = null;

        // Entering never conflicts with a stream, so it applies at once; only leaving asks first.
        if (!next) {
          try {
            const res = await fetch(`/api/chat/${orchestratorThreadId}/arcadia/multitask-view`, {
              credentials: "include",
              cache: "no-store",
            });

            if (res.ok) {
              const data = (await res.json()) as { activeStreamId?: string | null };

              activeStreamId = data.activeStreamId ?? null;
            }
          } catch {
            /* fall through — PATCH will re-check */
          }
        }

        if (!canToggleArcadiaMultitaskView({ activeStreamId, nextEnabled: next })) {
          setToggleBlockedReason(TOGGLE_BLOCKED_STREAMING);

          return false;
        }

        // Same-browser first.
        writeMultitaskViewLocal(orchestratorThreadId, next);
        applyEnabled(next);

        try {
          const res = await fetch(`/api/chat/${orchestratorThreadId}/arcadia/multitask-view`, {
            method: "PATCH",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ enabled: next }),
          });

          if (res.status === 409) {
            // Stream started under us — revert local.
            writeMultitaskViewLocal(orchestratorThreadId, !next);
            applyEnabled(!next);
            setToggleBlockedReason(TOGGLE_BLOCKED_STREAMING);

            return false;
          }

          if (!res.ok) {
            // Keep local optimistic value; poll may reconcile.
            return true;
          }
        } catch {
          return true;
        }

        return true;
      } finally {
        viewTogglePendingRef.current = false;
      }
    },
    [orchestratorThreadId, applyEnabled]
  );

  const toggleMultitaskView = useCallback(async (): Promise<boolean> => {
    return setMultitaskView(!enabledRef.current);
  }, [setMultitaskView]);

  const value = useMemo<ArcadiaMultitaskValue>(
    () => ({
      threadId,
      orchestratorThreadId,
      viewingSubagentId,
      agents,
      hasSubagentThreads,
      selectedId,
      selected,
      speakBinding,
      closingSpeakAgentId,
      liveSpeakAgentId,
      chatOpen,
      setChatOpen,
      shellOpen,
      setShellOpen,
      selectAgent,
      speakTo,
      speakToOrchestrator,
      endSpeak,
      applyAwarenessEvent,
      applyInboundDispatch,
      refreshBoard,
      subscribeHeartbeatNotices,
      layoutMode,
      multitaskViewEnabled,
      toggleMultitaskView,
      toggleBlockedReason,
      sendTarget,
      setSendTarget,
    }),
    [
      threadId,
      orchestratorThreadId,
      viewingSubagentId,
      agents,
      hasSubagentThreads,
      selectedId,
      selected,
      speakBinding,
      closingSpeakAgentId,
      liveSpeakAgentId,
      chatOpen,
      shellOpen,
      selectAgent,
      speakTo,
      speakToOrchestrator,
      endSpeak,
      applyAwarenessEvent,
      applyInboundDispatch,
      refreshBoard,
      subscribeHeartbeatNotices,
      layoutMode,
      multitaskViewEnabled,
      toggleMultitaskView,
      toggleBlockedReason,
      sendTarget,
    ]
  );

  return (
    <ArcadiaMultitaskContext.Provider value={value}>{children}</ArcadiaMultitaskContext.Provider>
  );
}

export function useArcadiaMultitask(): ArcadiaMultitaskValue {
  const ctx = useContext(ArcadiaMultitaskContext);

  if (!ctx) {
    throw new Error("useArcadiaMultitask must be used within ArcadiaMultitaskProvider");
  }

  return ctx;
}

export function useArcadiaMultitaskOptional(): ArcadiaMultitaskValue | null {
  return useContext(ArcadiaMultitaskContext);
}
