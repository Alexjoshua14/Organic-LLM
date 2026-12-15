/** Queue → worker: the child thread must still belong to this owner and orchestrator. */

export type SubagentRunHandoffLink = {
  agentId: string;
  parentThreadId: string;
};

export type SubagentRunHandoffTarget = {
  agentId: string;
  orchestratorId: string;
};

export const SUBAGENT_HANDOFF_DETACHED =
  "Subagent thread is no longer attached to this orchestrator";

export function isOwnedSubagentRunHandoff(
  link: SubagentRunHandoffLink | null | undefined,
  run: SubagentRunHandoffTarget
): link is SubagentRunHandoffLink {
  return Boolean(
    link && link.agentId === run.agentId && link.parentThreadId === run.orchestratorId
  );
}
