/** Only known reads may run in workers whose parent handles write approval. */
export const ERGON_TICKET_READ_TOOLS = [
  "ergon_list_projects",
  "ergon_list_issues",
  "ergon_get_issue",
  "ergon_list_issue_statuses",
  "ergon_list_issue_labels",
  "ergon_list_reminders",
  "ergon_resume_checkpoint",
] as const;

const ERGON_AGENT_READ_TOOLS = new Set([
  ...ERGON_TICKET_READ_TOOLS,
  "ergon_list_documents",
  "ergon_get_document",
  "ergon_get_clause",
  "ergon_list_open_questions",
  "ergon_get_issue_brief",
  "ergon_list_hooks",
  "ergon_list_agent_runs",
  "ergon_get_agent_run",
]);

export function isErgonAgentReadTool(name: string) {
  return ERGON_AGENT_READ_TOOLS.has(name);
}
