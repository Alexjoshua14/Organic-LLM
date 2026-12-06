import type { StageTurnSettings } from "@/lib/stage/schema";
import type { JevStageTurnErrorCode } from "./schema";

/**
 * A turn whose connection dropped before it finished.
 *
 * - `unsent`: no response ever opened, or Stage turned the turn away before it started. Jev
 *   most likely never saw it, so nothing is polled; Send again is the next step.
 * - `checking`: the stream opened, then dropped. The server keeps running the turn, so the
 *   client polls for the saved turn until the deadline.
 * - `expired`: checking reached the deadline without finding a saved turn.
 *
 * Send again reuses the request ID. The server returns a finished turn, reports that the turn is
 * still running, or runs it for the first time, so a resend never doubles a turn.
 */
export type JevStageInterruption = {
  requestId: string;
  message: string;
  settings?: StageTurnSettings;
  kind: "unsent" | "checking" | "expired";
  /** When the message was first submitted (epoch ms). Elapsed time counts from here. */
  startedAt: number;
  /** A resend found the turn still running. */
  stillRunning: boolean;
  /** Send again is in flight. */
  resending: boolean;
  /** Why Stage turned the turn away, when it said. */
  detail: string | null;
};

export function newJevStageInterruption(args: {
  requestId: string;
  message: string;
  settings?: StageTurnSettings;
  startedAt: number;
  kind: JevStageInterruption["kind"];
  detail?: string | null;
  stillRunning?: boolean;
}): JevStageInterruption {
  return {
    requestId: args.requestId,
    message: args.message,
    settings: args.settings,
    kind: args.kind,
    startedAt: args.startedAt,
    stillRunning: args.stillRunning ?? false,
    resending: false,
    detail: args.detail ?? null,
  };
}

/** A dropped connection is `checking` only once a response opened; before that, `unsent`. */
export function droppedTurnKind(opened: boolean): "unsent" | "checking" {
  return opened ? "checking" : "unsent";
}

/**
 * What a turn that ended in a coded stream error becomes. A running turn goes back to checking;
 * a busy Stage never started it, so it waits for Send again. Other errors stay errors.
 */
export function codedTurnKind(
  code: JevStageTurnErrorCode | undefined
): "unsent" | "checking" | null {
  if (code === "turn_running") return "checking";
  if (code === "stage_busy") return "unsent";

  return null;
}

/** Whether the person has to act: press Send again, type something new, or dismiss. */
export function interruptionNeedsAction(interruption: JevStageInterruption): boolean {
  return interruption.kind !== "checking" && !interruption.resending;
}

export function formatJevStageElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));

  if (seconds < 60) return `${seconds}s`;

  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/** One line for the status under Organic and the Insight live row. */
export function interruptionStatus(interruption: JevStageInterruption, elapsedMs?: number): string {
  if (interruption.resending) return "Sending again";
  if (interruption.kind === "unsent") return "Didn’t reach Jev";
  if (interruption.kind === "expired") return "No reply came through";
  const label = interruption.stillRunning
    ? "Jev is still working on this · checking"
    : "Reply is still coming · checking";

  return elapsedMs === undefined ? label : `${label} · ${formatJevStageElapsed(elapsedMs)}`;
}

/** The composer's placeholder, so it says whether to press Send again or type. */
export function interruptionPlaceholder(interruption: JevStageInterruption): string {
  if (interruption.resending) return "Sending your message again…";
  if (interruption.kind === "checking") return "Jev is still replying. You can send something new…";

  return "Press Send again, or type a new message…";
}
