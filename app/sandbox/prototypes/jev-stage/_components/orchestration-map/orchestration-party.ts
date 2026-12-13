import type { AgentDotState } from "@/components/agents/agent-dot-grid-motion";
import type { JevApprovalCard } from "@/lib/jev-stage/approval-schema";
import type { JevStageTraceEvent, JevStageTurnInsight } from "@/lib/jev-stage/schema";
import type { StageState, StageSubagent } from "@/lib/stage/schema";

import { foldJevTrace, emptyJevTraceView } from "@/lib/jev-stage/trace-view";

type StageDesign = NonNullable<StageState["design"]>;

/** Expedition phase shown on the map — only from real Stage/Jev state. */
export type ExpeditionPhase = "empty" | "resting" | "active" | "paused" | "failed" | "awaiting";

export type PartyRole = "organic" | "specialist" | "designer" | "decision";

export type PartyMember = {
  id: string;
  role: PartyRole;
  name: string;
  /** Stable mark seed — deterministic per identity. */
  seed: string;
  markState: AgentDotState;
  /** Current assignment the person can read without opening Conversation. */
  assignment: string | null;
  /** Latest result or failure note, when one exists. */
  result: string | null;
  statusLabel: string;
  /** World-grid cell (column, row) for isometric placement. */
  cell: { col: number; row: number };
  needsInput?: boolean;
};

export type PartyHandoff = {
  id: string;
  fromId: string;
  toId: string;
  label: string;
};

export type PartyTraceLine = {
  id: string;
  kind: "task" | "message" | "ai" | "handoff" | "decision";
  text: string;
  memberId: string | null;
  t: number;
};

export type ExpeditionParty = {
  phase: ExpeditionPhase;
  phaseLabel: string;
  members: PartyMember[];
  handoffs: PartyHandoff[];
  traces: PartyTraceLine[];
  focusedDefaultId: string | null;
};

const ORGANIC_ID = "organic";
const DESIGNER_ID = "designer";

/** Hash a string into a non-negative int — same seed always lands on the same cell. */
export function identityHash(seed: string): number {
  let hash = 2166136261;

  for (const character of seed) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  }

  return hash >>> 0 || 1;
}

/** Place specialists on a ring around Organic so identities stay stable across renders. */
export function partyCellFor(
  seed: string,
  role: PartyRole,
  index: number
): { col: number; row: number } {
  if (role === "organic") return { col: 0, row: 0 };
  if (role === "decision") return { col: 0, row: 2 };
  if (role === "designer") return { col: -2, row: 1 };

  const ring = [
    { col: 2, row: 0 },
    { col: -2, row: 0 },
    { col: 1, row: -2 },
    { col: -1, row: -2 },
    { col: 2, row: 2 },
    { col: -2, row: 2 },
  ] as const;
  const offset = identityHash(seed) % ring.length;
  const pick = ring[(offset + index) % ring.length]!;

  return { col: pick.col, row: pick.row };
}

function specialistMarkState(status: StageSubagent["status"]): AgentDotState {
  switch (status) {
    case "working":
      return "working";
    case "queued":
    case "canceling":
      return "waiting";
    case "failed":
      return "blocked";
    case "done":
      return "complete";
    case "canceled":
      return "idle";
  }
}

function specialistStatus(status: StageSubagent["status"]): string {
  switch (status) {
    case "working":
      return "Working";
    case "queued":
      return "Queued";
    case "canceling":
      return "Stopping";
    case "failed":
      return "Failed";
    case "done":
      return "Done";
    case "canceled":
      return "Canceled";
  }
}

function designerMarkState(status: StageDesign["status"]): AgentDotState {
  if (status === "failed") return "blocked";
  if (status === "canceling") return "waiting";

  return "working";
}

function capLine(text: string, max = 120): string {
  const cleaned = text.replace(/\s+/g, " ").trim();

  if (cleaned.length <= max) return cleaned;

  return `${cleaned.slice(0, Math.max(0, max - 1))}…`;
}

function foldEvents(events: JevStageTraceEvent[]) {
  return events.reduce(foldJevTrace, emptyJevTraceView());
}

function traceLinesFromEvents(
  events: JevStageTraceEvent[],
  members: PartyMember[]
): PartyTraceLine[] {
  const view = foldEvents(events);
  const lines: PartyTraceLine[] = [];
  const specialistIds = members.filter((m) => m.role === "specialist").map((m) => m.id);

  if (view.action) {
    lines.push({
      id: `action-${view.action.t}`,
      kind:
        view.action.action === "specialists" || view.action.action === "orchestrate"
          ? "handoff"
          : "task",
      text: capLine(`${view.action.action.replaceAll("_", " ")} · ${view.action.reason}`),
      memberId: ORGANIC_ID,
      t: view.action.t,
    });
  }

  for (const hop of view.hops) {
    const kind: PartyTraceLine["kind"] =
      hop.operation === "orchestrate" || hop.operation === "design" ? "handoff" : "ai";
    const label =
      hop.status === "active"
        ? `${hop.operation} in progress`
        : hop.status === "failed"
          ? `${hop.operation} failed`
          : hop.note
            ? capLine(hop.note)
            : `${hop.operation} finished`;

    lines.push({
      id: `hop-${hop.hopId}`,
      kind,
      text: label,
      memberId:
        hop.operation === "design"
          ? DESIGNER_ID
          : hop.operation === "orchestrate" && specialistIds[0]
            ? specialistIds[0]!
            : ORGANIC_ID,
      t: hop.endT ?? hop.startT,
    });

    for (const tool of [...hop.steps.flatMap((step) => step.tools), ...hop.pendingTools]) {
      const handoff =
        tool.name === "dispatch_specialists" ||
        tool.name === "dispatch_subagent" ||
        tool.name === "set_design_brief";

      lines.push({
        id: `tool-${hop.hopId}-${tool.name}-${tool.ms ?? hop.startT}`,
        kind: handoff ? "handoff" : "task",
        text: capLine(tool.effect ?? `${tool.name}${tool.result ? ` · ${tool.result}` : ""}`),
        memberId: handoff && specialistIds[0] ? specialistIds[0]! : ORGANIC_ID,
        t: hop.endT ?? hop.startT,
      });
    }
  }

  for (const fallback of view.fallbacks) {
    lines.push({
      id: `fallback-${fallback.t}`,
      kind: "message",
      text: capLine(`Fallback ${fallback.from} → ${fallback.to}: ${fallback.reason}`),
      memberId: ORGANIC_ID,
      t: fallback.t,
    });
  }

  if (view.done) {
    lines.push({
      id: `done-${view.done.t}`,
      kind: view.done.outcome === "ok" ? "message" : "ai",
      text:
        view.done.outcome === "ok"
          ? "Turn ready"
          : view.done.outcome === "limit_error"
            ? "Turn hit a limit"
            : "Turn failed",
      memberId: ORGANIC_ID,
      t: view.done.t,
    });
  }

  return lines.sort((a, b) => a.t - b.t).slice(-8);
}

function handoffsFromParty(members: PartyMember[], events: JevStageTraceEvent[]): PartyHandoff[] {
  const organic = members.find((m) => m.role === "organic");
  const handoffs: PartyHandoff[] = [];

  if (!organic) return handoffs;

  for (const member of members) {
    if (member.role === "specialist" || member.role === "designer") {
      handoffs.push({
        id: `hand-${organic.id}-${member.id}`,
        fromId: organic.id,
        toId: member.id,
        label: member.role === "designer" ? "Design brief" : "Dispatch",
      });
    }
  }

  const view = foldEvents(events);

  for (const fallback of view.fallbacks) {
    handoffs.push({
      id: `hand-fallback-${fallback.t}`,
      fromId: organic.id,
      toId: organic.id,
      label: capLine(`${fallback.from} → ${fallback.to}`),
    });
  }

  return handoffs;
}

export type BuildExpeditionPartyInput = {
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

/**
 * Build the expedition party from live Stage + Jev data only.
 * Never invents agents, meters, or looping demos.
 */
export function buildExpeditionParty(input: BuildExpeditionPartyInput): ExpeditionParty {
  const members: PartyMember[] = [
    {
      id: ORGANIC_ID,
      role: "organic",
      name: "Organic",
      seed: "organic-speak",
      markState: input.organicState,
      assignment: input.submittedMessage,
      result: null,
      statusLabel: input.organicStatus || (input.organicState === "idle" ? "Resting" : "Organic"),
      cell: partyCellFor("organic", "organic", 0),
    },
  ];

  const design = input.stage?.design ?? null;

  if (design) {
    members.push({
      id: DESIGNER_ID,
      role: "designer",
      name: "Designer",
      seed: design.id,
      markState: designerMarkState(design.status),
      assignment: design.brief,
      result: design.error ?? null,
      statusLabel:
        design.status === "failed"
          ? "Failed"
          : design.status === "canceling"
            ? "Stopping"
            : design.phase === "queued"
              ? "Queued"
              : "Designing",
      cell: partyCellFor(design.id, "designer", 0),
    });
  }

  const subagents = input.stage?.subagents ?? [];

  subagents.forEach((agent, index) => {
    members.push({
      id: agent.id,
      role: "specialist",
      name: agent.name,
      seed: agent.id,
      markState: specialistMarkState(agent.status),
      assignment: agent.goal,
      result: agent.result,
      statusLabel: specialistStatus(agent.status),
      cell: partyCellFor(agent.id, "specialist", index),
    });
  });

  for (const approval of input.approvals) {
    members.push({
      id: `decision-${approval.id}`,
      role: "decision",
      name: approval.title,
      seed: approval.id,
      markState: "blocked",
      assignment: approval.detail,
      result: approval.reason,
      statusLabel: "Needs your decision",
      cell: partyCellFor(approval.id, "decision", 0),
      needsInput: true,
    });
  }

  const latestInsight = input.insights.at(-1);
  const events = input.liveTrace.length > 0 ? input.liveTrace : (latestInsight?.trace ?? []);

  const activeSpecialists = subagents.some(
    (agent) =>
      agent.status === "queued" || agent.status === "working" || agent.status === "canceling"
  );
  const failedSpecialist = subagents.some((agent) => agent.status === "failed");
  const failedDesign = design?.status === "failed";
  const hasParty = members.some((m) => m.role !== "organic") || input.turnWorking;
  const awaiting = input.approvals.length > 0;

  let phase: ExpeditionPhase = "empty";

  if (awaiting) phase = "awaiting";
  else if (input.interruptionNeedsAction) phase = "paused";
  else if (input.turnFailed || failedDesign || failedSpecialist) phase = "failed";
  else if (input.turnWorking || activeSpecialists || design) phase = "active";
  else if (hasParty || latestInsight) phase = "resting";
  else phase = "empty";

  const phaseLabel = {
    empty: "Expedition at rest — no party on the field",
    resting: "Party resting",
    active: "Expedition under way",
    paused: "Expedition paused — connection needs attention",
    failed: "Expedition stalled",
    awaiting: "Decision needed before the party continues",
  }[phase];

  const decisionTraces: PartyTraceLine[] = input.approvals.map((approval, index) => ({
    id: `decision-trace-${approval.id}`,
    kind: "decision" as const,
    text: capLine(`Needs input · ${approval.title}`),
    memberId: `decision-${approval.id}`,
    t: index,
  }));

  const traces = [...traceLinesFromEvents(events, members), ...decisionTraces].slice(-10);
  const handoffs = handoffsFromParty(members, events);
  const focusedDefaultId =
    members.find((m) => m.needsInput)?.id ??
    members.find((m) => m.role === "specialist" && m.markState === "working")?.id ??
    members.find((m) => m.role === "designer")?.id ??
    ORGANIC_ID;

  return {
    phase,
    phaseLabel,
    members,
    handoffs,
    traces,
    focusedDefaultId: phase === "empty" ? null : focusedDefaultId,
  };
}

export function partyMemberById(party: ExpeditionParty, id: string | null): PartyMember | null {
  if (!id) return null;

  return party.members.find((member) => member.id === id) ?? null;
}
