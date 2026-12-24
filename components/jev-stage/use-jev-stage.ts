"use client";

import type { StageController } from "@/components/stage/stage";
import type { StageOperation, StageTurnSettings } from "@/lib/stage/schema";
import type {
  JevStageActionKind,
  JevStageSnapshot,
  JevStageStreamEvent,
  JevStageTraceEvent,
  JevStageTurnInsight,
} from "@/lib/jev-stage/schema";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  JEV_STAGE_CHANGED_EVENT,
  JEV_STAGE_REPLY_EVENT,
  JEV_STAGE_SYNC_CHANNEL,
  type JevApprovalAttempt,
  type JevApprovalCard,
} from "@/lib/jev-stage/approval-schema";
import { stageRequest, StageRequestError } from "@/components/stage/use-stage";
import { applyStageOperations, stageReservedRects } from "@/lib/stage/layout";
import { emptyStageState } from "@/lib/stage/schema";
import {
  JEV_STAGE_CLIENT_TIMEOUT_MS,
  JEV_STAGE_DESIGN_POLL_MS,
  JEV_STAGE_HEARTBEAT_MS,
  JEV_STAGE_TURN_DEADLINE_MS,
} from "@/lib/jev-stage/constants";
import {
  codedTurnKind,
  droppedTurnKind,
  interruptionStatus,
  newJevStageInterruption,
  type JevStageInterruption,
} from "@/lib/jev-stage/interruption";
import { createLiveStreamBatch } from "@/lib/jev-stage/live-stream-batch";
import { emptyJevStageBundle } from "@/lib/jev-stage/schema";
import { shortModel } from "@/lib/jev-stage/trace-view";

export type JevStageAdmissionTiming = {
  submitToQueuedMs: number | null;
  submitToReservedMs: number | null;
  submitToAcceptedMs: number | null;
  serverQueuedMs: number | null;
  serverReservedMs: number | null;
  serverAcceptedMs: number | null;
};

function emptyAdmissionTiming(): JevStageAdmissionTiming {
  return {
    submitToQueuedMs: null,
    submitToReservedMs: null,
    submitToAcceptedMs: null,
    serverQueuedMs: null,
    serverReservedMs: null,
    serverAcceptedMs: null,
  };
}

const ACTION_LABEL: Record<JevStageActionKind, string> = {
  respond: "Respond",
  orchestrate: "Orchestrate",
  memory_search: "Memory search",
  web_search: "Web search",
  view_switch: "Switch view",
  captures: "File captures",
  recall: "Recall memories",
  clear_pieces: "Clear pieces",
  designer_brief: "Brief designer",
  specialists: "Dispatch specialists",
};

const CORRECTION_LABEL = {
  queued: "Correction received · waiting for the next model step",
  delivered: "Correction delivered",
  undelivered: "Correction wasn’t delivered",
  unconfirmed: "Correction delivery couldn’t be confirmed",
} as const;

async function readNdjson(
  response: Response,
  onEvent: (event: JevStageStreamEvent) => void
): Promise<void> {
  if (!response.body) throw new Error("No stream body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  for (;;) {
    const { done, value } = await reader.read();

    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");

    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();

      if (!trimmed) continue;
      onEvent(JSON.parse(trimmed) as JevStageStreamEvent);
    }
  }
  // The server terminates each event with a newline. A tail fragment is an interrupted stream.
}

export function useJevStage(): StageController & {
  insights: JevStageTurnInsight[];
  approvals: JevApprovalCard[];
  attempts: JevApprovalAttempt[];
  deciding: boolean;
  decideApproval: (id: string, approved: boolean, note: string) => Promise<boolean>;
  streamingText: string;
  working: boolean;
  correctionStatus: string | null;
  submittedMessage: { id: string; text: string } | null;
  /** The latest turn's dropped connection, while it needs a notice under Organic. */
  interruption: JevStageInterruption | null;
  /** Send the interrupted turn again with its request ID. Resolves true once it reached Jev. */
  resend: () => Promise<boolean>;
  dismiss: () => void;
  turnStatus: string;
  liveTrace: JevStageTraceEvent[];
  admissionTiming: JevStageAdmissionTiming | null;
  recovering: boolean;
  designerStatus: string | null;
  setEval: (turnId: string, signal: "up" | "down", note?: string | null) => Promise<void>;
} {
  const [bundle, setBundle] = useState<JevStageSnapshot>(() => ({
    ...emptyJevStageBundle(),
    version: -1,
    observedAt: -1,
    approvals: [],
    attempts: [],
  }));
  const { approvals, attempts } = bundle;
  const pendingDecision = attempts.some(
    ({ status }) => status === "claimed" || status === "executing"
  );
  const channel = useRef<BroadcastChannel | null>(null);
  const [deciding, setDeciding] = useState(false);
  const decisionLock = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [active, setActive] = useState(0);
  const [correctionStatus, setCorrectionStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [submittedMessage, setSubmittedMessage] = useState<{ id: string; text: string } | null>(
    null
  );
  const [turnStatus, setTurnStatus] = useState("");
  const [liveTrace, setLiveTrace] = useState<JevStageTraceEvent[]>([]);
  const [admissionTiming, setAdmissionTiming] = useState<JevStageAdmissionTiming | null>(null);
  const [quietTurn, setQuietTurn] = useState(false);
  const [recovery, setRecovery] = useState<Record<string, number>>({});
  const [interruption, setInterruption] = useState<JevStageInterruption | null>(null);
  const recovering = Object.keys(recovery).length > 0;
  const [designOffline, setDesignOffline] = useState(false);
  const designActive = bundle.stage.design?.status === "working";
  const specialistActive = bundle.stage.subagents?.some(
    (job) => job.status === "queued" || job.status === "working" || job.status === "canceling"
  );
  const designPhase = bundle.stage.design?.phase;
  const designerStatus = designActive
    ? designOffline
      ? "Reconnecting to the designer"
      : designPhase === "queued"
        ? "Waiting for the designer"
        : "Building your stage pieces"
    : null;
  const current = useRef(bundle);
  const sendLock = useRef(false);
  const mounted = useRef(true);
  const latestRequest = useRef<string | null>(null);
  const localLayoutRevision = useRef<number | null>(null);
  const accept = useCallback((next: JevStageSnapshot, localLayout = false) => {
    // The Stage revision alone does not advance on claim or dispatch. Apply the
    // whole snapshot together or a late empty refresh could hide a newer card.
    const previous = current.current;
    if (
      !mounted.current ||
      !next?.stage ||
      !Number.isSafeInteger(next.stage.revision) ||
      !Array.isArray(next.insights) ||
      !Number.isSafeInteger(next.version) ||
      !Number.isSafeInteger(next.observedAt) ||
      !Array.isArray(next.approvals) ||
      !Array.isArray(next.attempts) ||
      next.version < previous.version ||
      next.stage.revision < previous.stage.revision ||
      (!localLayout && next.version === previous.version && next.observedAt <= previous.observedAt)
    ) {
      return false;
    }

    if (localLayout) {
      localLayoutRevision.current = next.stage.revision;
    } else if (localLayoutRevision.current === next.stage.revision) {
      next = { ...next, stage: current.current.stage };
    } else {
      localLayoutRevision.current = null;
    }

    current.current = next;
    setBundle(next);
    return true;
  }, []);

  const load = useCallback(async () => {
    try {
      const data = await stageRequest<JevStageSnapshot>("/api/prototypes/jev-stage");

      if (accept(data)) setError(null);
    } catch (cause) {
      if (mounted.current) {
        setError(
          cause instanceof StageRequestError && cause.status === 401
            ? "Sign in with lab access to open Jev Stage."
            : cause instanceof Error
              ? cause.message
              : "Couldn’t load Jev Stage."
        );
      }
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [accept]);

  useEffect(() => {
    mounted.current = true;
    void load();
    const reload = () => void load();

    // Other tabs send an invalidation only. All data comes from the authenticated GET.
    if (typeof window.BroadcastChannel === "function") {
      channel.current = new window.BroadcastChannel(JEV_STAGE_SYNC_CHANNEL);
      channel.current.onmessage = reload;
    }
    window.addEventListener("online", reload);
    window.addEventListener("focus", reload);
    window.addEventListener(JEV_STAGE_CHANGED_EVENT, reload);
    return () => {
      channel.current?.close();
      channel.current = null;
      window.removeEventListener("online", reload);
      window.removeEventListener("focus", reload);
      window.removeEventListener(JEV_STAGE_CHANGED_EVENT, reload);
      mounted.current = false;
    };
  }, [load]);

  useEffect(() => {
    if (!recovering) return;
    for (const id of Object.keys(recovery)) {
      const recovered = bundle.insights.find((insight) => insight.turnId === id);

      if (!recovered) continue;
      setRecovery((pending) => {
        const next = { ...pending };

        delete next[id];
        return next;
      });
      setInterruption((value) => (value?.requestId === id ? null : value));
      if (latestRequest.current === id) {
        setSubmittedMessage(null);
        if (recovered.correction)
          setCorrectionStatus(CORRECTION_LABEL[recovered.correction.status]);
        setError(null);
      }
    }
  }, [bundle.insights, recovery, recovering]);

  const hasCards = approvals.length > 0;
  useEffect(() => {
    if (!designActive && !specialistActive && !recovering && !pendingDecision && !hasCards) return;
    let disposed = false;
    let timer: number | undefined;
    let polling = false;

    async function poll() {
      if (disposed || polling) return;
      polling = true;

      try {
        const data = await stageRequest<JevStageSnapshot>("/api/prototypes/jev-stage", {
          signal: AbortSignal.timeout(JEV_STAGE_CLIENT_TIMEOUT_MS),
        });

        if (disposed) return;
        setDesignOffline(false);
        accept(data);
      } catch {
        if (!disposed) setDesignOffline(true);
      } finally {
        polling = false;
        if (!disposed) {
          for (const [id, until] of Object.entries(recovery)) {
            if (Date.now() < until || current.current.insights.some((item) => item.turnId === id))
              continue;
            setRecovery((pending) => {
              const next = { ...pending };

              delete next[id];
              return next;
            });
            // No saved turn by the deadline: the notice offers Send again and Dismiss.
            setInterruption((value) =>
              value?.requestId === id ? { ...value, kind: "expired", stillRunning: false } : value
            );
          }
          timer = window.setTimeout(poll, JEV_STAGE_DESIGN_POLL_MS);
        }
      }
    }

    if (recovering || designActive || specialistActive) void poll();
    else timer = window.setTimeout(poll, JEV_STAGE_DESIGN_POLL_MS);

    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [accept, designActive, specialistActive, recovery, recovering, pendingDecision, hasCards]);

  /**
   * Post one turn and follow its stream. A resend passes the interrupted turn's request ID, so
   * the server answers with the saved turn, reports it still running, or runs it once.
   */
  const startTurn = useCallback(
    (
      requestId: string,
      message: string,
      settings: StageTurnSettings | undefined,
      startedAt: number,
      resending: boolean
    ) => {
      sendLock.current = true;
      setSending(true);
      setError(null);
      setStreamingText("");
      const isLatest = () => mounted.current && latestRequest.current === requestId;
      const clearInterruption = () =>
        setInterruption((value) => (value?.requestId === requestId ? null : value));
      latestRequest.current = requestId;
      if (!resending) setInterruption(null);
      const liveBatch = createLiveStreamBatch({
        onFlush: ({ delta, traces }) => {
          if (!isLatest()) return;
          if (delta) setStreamingText((value) => value + delta);
          if (traces.length) setLiveTrace((events) => [...events, ...traces]);
        },
      });
      setActive((count) => count + 1);
      setCorrectionStatus(null);

      setSubmittedMessage({ id: requestId, text: message });
      setTurnStatus(resending ? "Sending again" : "Received");
      setLiveTrace([]);
      const submitAt = performance.now();
      const timing = emptyAdmissionTiming();
      setAdmissionTiming(timing);
      setQuietTurn(false);
      const abort = new AbortController();
      let timeout: number | undefined;
      let lastUpdate = performance.now();
      // Whether the route answered. Before that, a dropped connection most likely never reached Jev.
      let opened = false;
      const interrupt = (
        kind: JevStageInterruption["kind"],
        extra: { detail?: string | null; stillRunning?: boolean } = {}
      ) => {
        if (kind === "checking") {
          setRecovery((pending) => ({
            ...pending,
            [requestId]: Date.now() + JEV_STAGE_TURN_DEADLINE_MS,
          }));
        }
        if (isLatest()) {
          setInterruption(
            newJevStageInterruption({ requestId, message, settings, startedAt, kind, ...extra })
          );
        }
      };
      let admitted = false;
      let resolveSend: (accepted: boolean) => void;
      const submitted = new Promise<boolean>((resolve) => {
        resolveSend = resolve;
      });
      const releaseComposer = (accepted: boolean) => {
        if (admitted) return;
        admitted = true;
        sendLock.current = false;
        if (mounted.current) setSending(false);
        resolveSend(accepted);
      };
      const publishTiming = () => {
        if (isLatest()) setAdmissionTiming({ ...timing });
      };
      const markAdmission = (
        phase: "queued" | "reserved" | "accepted",
        serverMs: number | null
      ) => {
        const clientMs = Math.round(performance.now() - submitAt);

        if (phase === "queued") {
          timing.submitToQueuedMs = clientMs;
          timing.serverQueuedMs = serverMs;
          performance.mark(`jev-stage:queued:${requestId}`);
        } else if (phase === "reserved") {
          timing.submitToReservedMs = clientMs;
          timing.serverReservedMs = serverMs;
          performance.mark(`jev-stage:reserved:${requestId}`);
        } else {
          timing.submitToAcceptedMs = clientMs;
          timing.serverAcceptedMs = serverMs;
          performance.mark(`jev-stage:accepted:${requestId}`);
          try {
            performance.measure(
              `jev-stage:submit-to-accepted:${requestId}`,
              `jev-stage:submit:${requestId}`,
              `jev-stage:accepted:${requestId}`
            );
          } catch {
            // Marks may be missing if the Performance API rejected an earlier mark.
          }
        }
        publishTiming();
      };

      performance.mark(`jev-stage:submit:${requestId}`);
      const resetTimeout = () => {
        window.clearTimeout(timeout);
        timeout = window.setTimeout(() => abort.abort(), JEV_STAGE_CLIENT_TIMEOUT_MS);
      };

      resetTimeout();

      void (async () => {
        try {
          const response = await fetch("/api/prototypes/jev-stage", {
            method: "POST",
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ message, requestId, settings }),
            signal: abort.signal,
          });

          if (!response.ok) {
            const data = await response.json().catch(() => null);

            throw new StageRequestError(data?.error ?? "Turn failed", response.status);
          }
          opened = true;

          let sawDone = false;
          let streamFailed = false;
          let coded: { kind: "unsent" | "checking"; message: string } | null = null;
          let writing: string | null = null;

          await readNdjson(response, (event) => {
            if (!mounted.current) return;
            resetTimeout();
            if (event.type === "error") {
              const kind = codedTurnKind(event.code);

              if (kind) {
                coded = { kind, message: event.message };
                return;
              }
            }
            if (event.type === "admission") {
              markAdmission(event.phase, event.t);
              if (!isLatest()) return;
              // Queued/reserved are progress only — never reopen the composer here.
              if (event.phase === "queued" || event.phase === "reserved") {
                setTurnStatus("Queued");
              }
              return;
            }
            if (event.type === "accepted") {
              if (timing.submitToAcceptedMs == null) markAdmission("accepted", null);
              clearInterruption();
              releaseComposer(true);
              return;
            }
            if (event.type === "done") {
              sawDone = true;
              liveBatch.flush();
              clearInterruption();
              releaseComposer(true);
              if (!accept(event.snapshot) || event.replayed) return;
              channel.current?.postMessage("refresh");
              const { messages } = event.snapshot.stage;
              const userIndex = messages.findIndex((entry) => entry.id === requestId);
              const reply = userIndex < 0 ? null : messages[userIndex + 1];

              if (reply?.role === "assistant" && !reply.author) {
                window.dispatchEvent(
                  new CustomEvent(JEV_STAGE_REPLY_EVENT, { detail: reply.text })
                );
              }
            }
            if (event.type === "limit_error" || event.type === "error") streamFailed = true;
            if (!isLatest()) return;
            if (event.type === "correction") {
              const label = CORRECTION_LABEL[event.correction.status];

              setCorrectionStatus(label);
              setTurnStatus(label);
              return;
            }
            if (event.type === "heartbeat") {
              setQuietTurn(performance.now() - lastUpdate >= JEV_STAGE_HEARTBEAT_MS);

              return;
            }
            lastUpdate = performance.now();
            setQuietTurn(false);
            if (event.type === "delta") {
              liveBatch.pushDelta(event.text);
              if (writing) setTurnStatus(writing);
            } else if (event.type === "route") {
              const action = ACTION_LABEL[event.selected.kind];

              setTurnStatus(
                event.fellBack
                  ? `Falling back to ${action}`
                  : `Jev chose ${action} · ${event.selected.confidence.toFixed(2)}`
              );
            } else if (event.type === "trace") {
              const trace = event.event;

              liveBatch.pushTrace(trace);

              switch (trace.kind) {
                case "jev.start":
                  setTurnStatus("Jev is choosing a route");
                  break;
                case "hop.start":
                  if (trace.model) {
                    const model = shortModel(trace.model);

                    writing = `Writing with ${model}`;
                    setTurnStatus(
                      trace.operation === "orchestrate"
                        ? `Orchestrating with ${model}`
                        : `Preparing a reply with ${model}`
                    );
                  }
                  break;
                case "hop.first_token":
                  setTurnStatus(writing ?? "Writing a reply");
                  break;
                case "hop.tool": {
                  const name = trace.tool.name.replaceAll("_", " ");
                  const label = name.charAt(0).toUpperCase() + name.slice(1);

                  setTurnStatus(
                    trace.tool.ok === false
                      ? `${label} failed`
                      : (trace.tool.effect ?? `${label} complete`)
                  );
                  break;
                }
                case "hop.end":
                  if (trace.note && trace.ok) setTurnStatus(trace.note);
                  break;
                case "fallback":
                  setTurnStatus(
                    trace.to === "respond"
                      ? "Falling back to Respond"
                      : "Preparing a fallback reply"
                  );
                  break;
              }
            } else if (event.type === "limit_error" || event.type === "error") {
              setError(event.message);
            }
          });
          liveBatch.flush();
          if (isLatest()) setStreamingText("");
          // TS narrows `coded` to null here; the stream callback assigns it.
          const turnedAway = coded as { kind: "unsent" | "checking"; message: string } | null;

          if (turnedAway) {
            interrupt(
              turnedAway.kind,
              turnedAway.kind === "checking"
                ? { stillRunning: true }
                : { detail: turnedAway.message }
            );
            // A send's message now lives in the notice, so the composer clears. A resend reports
            // whether it reached Jev.
            releaseComposer(!resending || turnedAway.kind === "checking");
            return;
          }
          if (!sawDone && !streamFailed) interrupt("checking");
          if (streamFailed) clearInterruption();
          if (isLatest()) {
            if (sawDone && !streamFailed) setSubmittedMessage(null);
            else if (streamFailed) setTurnStatus("Message could not be completed");
          }
          releaseComposer(!streamFailed);
        } catch (cause) {
          liveBatch.flush();
          if (isLatest()) setStreamingText("");
          if (abort.signal.aborted || cause instanceof TypeError) {
            interrupt(droppedTurnKind(opened));
            releaseComposer(!resending || opened);
          } else if (resending && cause instanceof StageRequestError) {
            // The route answered before the turn started, so Send again stays safe.
            interrupt("unsent", { detail: cause.message });
            releaseComposer(false);
          } else {
            clearInterruption();
            if (isLatest()) {
              setError(cause instanceof Error ? cause.message : "Your message couldn’t be sent.");
              setTurnStatus("Message could not be completed");
            }
            releaseComposer(false);
          }
        } finally {
          liveBatch.dispose();
          window.clearTimeout(timeout);
          if (mounted.current) setActive((count) => count - 1);
        }
      })();

      return submitted;
    },
    [accept]
  );

  const send = useCallback(
    async (message: string, settings?: StageTurnSettings) => {
      if (sendLock.current) return false;

      return startTurn(crypto.randomUUID(), message, settings, Date.now(), false);
    },
    [startTurn]
  );

  const resend = useCallback(async () => {
    const pending = interruption;

    if (!pending || pending.resending || sendLock.current) return false;
    setRecovery((entries) => {
      if (!(pending.requestId in entries)) return entries;
      const next = { ...entries };

      delete next[pending.requestId];
      return next;
    });
    setInterruption({ ...pending, resending: true, detail: null });

    return startTurn(pending.requestId, pending.message, pending.settings, pending.startedAt, true);
  }, [interruption, startTurn]);

  /** Clear the notice. A turn still being checked keeps polling, and its reply lands normally. */
  const dismiss = useCallback(() => {
    if (interruption && latestRequest.current === interruption.requestId) {
      latestRequest.current = null;
    }
    setInterruption(null);
    setSubmittedMessage(null);
    setTurnStatus("");
  }, [interruption]);

  const mutate = useCallback(
    async (operations: StageOperation[]) => {
      setSaving(true);
      try {
        const previous = current.current.stage;
        const nextStage = {
          ...previous,
          widgets: applyStageOperations(previous.widgets, operations, stageReservedRects(previous)),
        };
        const next = { ...current.current, stage: nextStage };

        accept(next, true);

        return true;
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "That change couldn’t be saved.");

        return false;
      } finally {
        if (mounted.current) setSaving(false);
      }
    },
    [accept]
  );

  const decideApproval = useCallback(
    async (id: string, approved: boolean, note: string) => {
      const card = bundle.approvals.find((item) => item.id === id);
      if (!card || decisionLock.current || current.current.version !== bundle.version) return false;
      decisionLock.current = true;
      setDeciding(true);
      setError(null);
      try {
        const result = await stageRequest<{
          snapshot: JevStageSnapshot;
          attempt: JevApprovalAttempt;
          replayed: boolean;
        }>("/api/prototypes/jev-stage", {
          method: "POST",
          body: JSON.stringify({
            action: "decide-approval",
            id,
            approved,
            note,
            version: card.version,
            idempotencyKey: card.idempotencyKey,
            snapshotVersion: bundle.version,
          }),
        });

        if (accept(result.snapshot) && !result.replayed) {
          channel.current?.postMessage("refresh");
          const visible = result.snapshot.attempts.some(
            (attempt) => attempt.idempotencyKey === card.idempotencyKey
          );
          if (visible && result.attempt.reply) {
            window.dispatchEvent(
              new CustomEvent(JEV_STAGE_REPLY_EVENT, { detail: result.attempt.reply })
            );
          }
        }

        return true;
      } catch (cause) {
        await load();
        setError(cause instanceof Error ? cause.message : "Couldn’t record your decision.");

        return false;
      } finally {
        decisionLock.current = false;
        setDeciding(false);
      }
    },
    [accept, bundle.approvals, bundle.version, load]
  );

  const reset = useCallback(async () => {
    try {
      const data = await stageRequest<JevStageSnapshot>("/api/prototypes/jev-stage", {
        method: "POST",
        body: JSON.stringify({ action: "reset" }),
      });

      if (!accept(data)) return false;
      channel.current?.postMessage("refresh");
      latestRequest.current = null;
      setError(null);
      setSubmittedMessage(null);
      setRecovery({});
      setInterruption(null);
      setCorrectionStatus(null);

      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t reset.");

      return false;
    }
  }, [accept]);

  const setEval = useCallback(
    async (turnId: string, signal: "up" | "down", note?: string | null) => {
      const data = await stageRequest<{
        bundle: JevStageSnapshot | null;
        durable: { signal: "up" | "down"; note: string | null };
      }>("/api/prototypes/jev-stage/eval", {
        method: "POST",
        body: JSON.stringify({ turnId, signal, note: note ?? null }),
      });

      if (data.bundle) {
        accept(data.bundle);
        return;
      }
      // Saved, but a running turn held the Stage: show the stored rating locally.
      if (!mounted.current) return;
      const saved = { signal: data.durable.signal, note: data.durable.note };
      const next = {
        ...current.current,
        insights: current.current.insights.map((insight) =>
          insight.turnId === turnId ? { ...insight, eval: saved } : insight
        ),
      };

      current.current = next;
      setBundle(next);
    },
    [accept]
  );

  const requestDesignChange = useCallback(
    async (action: "retry-design" | "cancel-design" | "cancel-specialist", jobId?: string) => {
      try {
        const data = await stageRequest<JevStageSnapshot>("/api/prototypes/jev-stage", {
          method: "POST",
          body: JSON.stringify({ action, ...(jobId ? { jobId } : {}) }),
        });

        accept(data);
        setError(null);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not update the designer.");
      }
    },
    [accept]
  );
  const retryDesign = useCallback(() => requestDesignChange("retry-design"), [requestDesignChange]);
  const cancelSubagent = useCallback(
    async (id: string) => {
      await requestDesignChange(
        id === current.current.stage.design?.id ? "cancel-design" : "cancel-specialist",
        id
      );
    },
    [requestDesignChange]
  );

  // The notice belongs to the message under Organic; a dismissed or replaced one isn't shown.
  const shownInterruption =
    interruption && submittedMessage?.id === interruption.requestId ? interruption : null;

  return useMemo(
    () => ({
      state: bundle.stage ?? emptyStageState(),
      error,
      loading,
      sending,
      working: active > 0 || recovering,
      correctionStatus,
      saving,
      send,
      mutate,
      refresh: load,
      retryDesign,
      cancelSubagent,
      reset,
      insights: bundle.insights,
      approvals,
      attempts,
      deciding,
      decideApproval,
      streamingText,
      submittedMessage,
      interruption: shownInterruption,
      resend,
      dismiss,
      turnStatus: shownInterruption
        ? interruptionStatus(shownInterruption)
        : quietTurn && active > 0
          ? `Still working · ${turnStatus}`
          : turnStatus,
      liveTrace,
      admissionTiming,
      recovering,
      designerStatus,
      setEval,
    }),
    [
      bundle.stage,
      bundle.insights,
      approvals,
      attempts,
      deciding,
      decideApproval,
      error,
      loading,
      sending,
      saving,
      send,
      mutate,
      load,
      retryDesign,
      cancelSubagent,
      reset,
      streamingText,
      submittedMessage,
      turnStatus,
      liveTrace,
      admissionTiming,
      shownInterruption,
      resend,
      dismiss,
      recovering,
      active,
      correctionStatus,
      designerStatus,
      quietTurn,
      setEval,
    ]
  );
}
