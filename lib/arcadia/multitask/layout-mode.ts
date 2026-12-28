import type { ArcadiaSubagent } from "@/lib/arcadia/multitask/types";

/**
 * Overlay = normal chat (+ optional floating Multitask drawer when toggled off).
 * Dashboard = user-toggled multiagent board with confined chat.
 */
export type ArcadiaMultitaskLayoutMode = "overlay" | "dashboard";

/** Where the Arcadia composer is explicitly addressing outbound text. */
export type ArcadiaMultitaskSendTarget =
  | { kind: "orchestrator" }
  | { kind: "subagent"; agentId: string };

export const DEFAULT_MULTITASK_SEND_TARGET: ArcadiaMultitaskSendTarget = {
  kind: "orchestrator",
};

/** Statuses the board keeps in view: at work, or stopped until the user steps in. */
const ARCADIA_ACTIVE_STATUSES = new Set<ArcadiaSubagent["status"]>(["working", "blocked"]);

/**
 * Dashboard / board split (CSS `lg`). Keep next to layout — do not scatter magic widths.
 * Below this, the multitask dashboard is a single-column scroll + docked composer stack.
 *
 * Desktop intent (see screenshot cleanup): orchestrator chat is the main interaction and must
 * win width; the agent list is a supporting column. Gutters and top pad sit next to the grid.
 */
export const MULTITASK_DASHBOARD_WIDE_MIN_PX = 1024;

/** Compact header gap below the navigation clearance provided by the host. */
export const MULTITASK_DESKTOP_PAD_TOP_PX = 8;
export const MULTITASK_DESKTOP_PAD_X_PX = 16;
export const MULTITASK_DESKTOP_PAD_BOTTOM_PX = 12;

/** Gap between chat surface and agent board (calm seam — no hard rule). */
export const MULTITASK_DESKTOP_GUTTER_PX = 20;

/**
 * Agent board column on wide desktop. Cap keeps chat (`1fr`) wider than the board at typical
 * laptop widths (≥ {@link MULTITASK_DASHBOARD_WIDE_MIN_PX}).
 */
export const MULTITASK_DESKTOP_AGENT_COL_MIN_PX = 260;
export const MULTITASK_DESKTOP_AGENT_COL_MAX_PX = 300;

/** Cross-device poll while an Arcadia thread page is open (ms). */
export const MULTITASK_VIEW_POLL_MS = 2_500;
/** Ordinary chat checks for cross-device changes without polling the worker APIs. */
export const MULTITASK_VIEW_POLL_IDLE_MS = 30_000;

/**
 * True when, at a given viewport width, the confined chat column is wider than the agent column.
 * Used by layout tests — mirrors the CSS `1fr` + capped agent track.
 */
export function desktopChatWiderThanAgentColumn(viewportWidthPx: number): boolean {
  const usable = viewportWidthPx - MULTITASK_DESKTOP_PAD_X_PX * 2 - MULTITASK_DESKTOP_GUTTER_PX;
  const agentCol = Math.min(
    MULTITASK_DESKTOP_AGENT_COL_MAX_PX,
    Math.max(MULTITASK_DESKTOP_AGENT_COL_MIN_PX, usable * 0.32)
  );
  const chatCol = usable - agentCol;

  return chatCol > agentCol;
}

/** Work is in flight. A blocked agent has stopped, so it never counts as running. */
export function isArcadiaSubagentRunning(agent: Pick<ArcadiaSubagent, "status">): boolean {
  return agent.status === "working";
}

/** Stays on the board without the finished-agent grace period. */
export function isArcadiaSubagentActive(agent: Pick<ArcadiaSubagent, "status">): boolean {
  return ARCADIA_ACTIVE_STATUSES.has(agent.status);
}

/** Count line for a collapsed board, where the cards' own status labels are hidden. */
export function subagentCountLabel(agents: ReadonlyArray<Pick<ArcadiaSubagent, "status">>): string {
  const running = agents.filter(isArcadiaSubagentRunning).length;
  const stopped = agents.filter((agent) => agent.status === "blocked").length;
  const attention = stopped > 0 ? `${stopped} ${stopped === 1 ? "needs" : "need"} attention` : null;

  return [running > 0 || !attention ? `${running} running` : null, attention]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Layout follows the per-thread user toggle only.
 * A working sandbox agent must not force the dashboard on.
 */
export function resolveArcadiaMultitaskLayoutMode(
  multitaskViewEnabled: boolean
): ArcadiaMultitaskLayoutMode {
  return multitaskViewEnabled ? "dashboard" : "overlay";
}

/**
 * Refuse *leaving* Multiagent while this thread still has a live LLM stream: that turn may be
 * dispatching to workers, and the flag would cut it off. *Entering* is always allowed: the
 * server reads the flag once, when it prepares a turn, so a stream already in flight is a plain
 * reply and the next message is the first to delegate.
 * `activeStreamId` mirrors `threads.active_stream_id` (or a client stream counter).
 */
export function canToggleArcadiaMultitaskView(args: {
  activeStreamId: string | null | undefined;
  /** The value the toggle would set. */
  nextEnabled: boolean;
}): boolean {
  if (args.nextEnabled) return true;

  const id = args.activeStreamId?.trim();

  return !id;
}

export function formatSendTargetLabel(
  target: ArcadiaMultitaskSendTarget,
  agents: ReadonlyArray<Pick<ArcadiaSubagent, "id" | "name">>
): string {
  if (target.kind === "orchestrator") return "Orchestrator";

  const agent = agents.find((a) => a.id === target.agentId);

  return agent?.name ?? "Subagent";
}

/**
 * Condensed layout (below {@link MULTITASK_DASHBOARD_WIDE_MIN_PX}): chat keeps the full page so
 * CoreInput sits where it does in plain Arcadia, and subagents ride a horizontal swipe row just
 * above the composer. Card width is tuned so ~1.8 cards show on a 390px phone — the partial card
 * signals the row scrolls.
 */
export const MULTITASK_CONDENSED_CARD_WIDTH_PX = 192;
export const MULTITASK_CONDENSED_CARD_GAP_PX = 8;
/** Matches the composer's own mobile gutter (`px-4`), so the row lines up with CoreInput. */
export const MULTITASK_CONDENSED_GUTTER_PX = 16;

/** How many condensed cards are visible at a viewport width (fractional = partly visible). */
export function multitaskCondensedCardsInView(viewportWidthPx: number): number {
  const usable = viewportWidthPx - MULTITASK_CONDENSED_GUTTER_PX * 2;

  return (
    (usable + MULTITASK_CONDENSED_CARD_GAP_PX) /
    (MULTITASK_CONDENSED_CARD_WIDTH_PX + MULTITASK_CONDENSED_CARD_GAP_PX)
  );
}
