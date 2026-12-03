type ConnectorIdentity = { id: string; name: string };

export type ConnectorCall = {
  toolName: string;
  state: "input-streaming" | "input-available" | "output-available" | "output-error";
  input?: unknown;
  output?: unknown;
  errorText?: string;
};

export type ConnectorTicket = { id: string; title?: string; url?: string };

type Action = {
  verb:
    | "Reading"
    | "Searching"
    | "Listing"
    | "Writing"
    | "Commenting"
    | "Creating"
    | "Updating"
    | "Starting";
  past: string;
  failure: string;
  subject: string;
  write?: boolean;
};

export type ConnectorActivity = {
  connector: ConnectorIdentity;
  verb: Action["verb"];
  status: "preparing" | "running" | "done" | "failed";
  write: boolean;
  summary: string;
  ticket?: ConnectorTicket;
  tickets: ConnectorTicket[];
  details: string[];
};

const ERGON = { id: "ergon", name: "Ergon" };
const ERGON_LISTS: Record<string, { field: string; singular: string; plural: string }> = {
  ergon_list_issues: { field: "issues", singular: "issue", plural: "issues" },
  ergon_list_projects: { field: "projects", singular: "project", plural: "projects" },
  ergon_list_issue_statuses: {
    field: "statuses",
    singular: "issue status",
    plural: "issue statuses",
  },
  ergon_list_issue_labels: { field: "labels", singular: "issue label", plural: "issue labels" },
  ergon_list_documents: { field: "documents", singular: "document", plural: "documents" },
  ergon_list_open_questions: {
    field: "openQuestions",
    singular: "open question",
    plural: "open questions",
  },
  ergon_list_hooks: { field: "hooks", singular: "automation", plural: "automations" },
  ergon_list_agent_runs: { field: "runs", singular: "agent run", plural: "agent runs" },
};
const ERGON_READS: Record<string, string> = {
  ergon_get_issue: "issue",
  ergon_get_issue_brief: "issue brief",
  ergon_get_document: "document",
  ergon_get_clause: "clause",
  ergon_get_agent_run: "agent run",
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function textValue(value: unknown, limit = 120): string | undefined {
  if (typeof value !== "string") return undefined;

  const text = value.trim();

  return text.length > limit ? `${text.slice(0, limit)}…` : text || undefined;
}

function ticketId(value: unknown): string | undefined {
  return typeof value === "string" && /^[a-z][a-z0-9]+-\d+$/i.test(value.trim())
    ? value.trim().toUpperCase()
    : undefined;
}

function externalUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;

  try {
    const url = new URL(value);

    if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) {
      return url.href;
    }
  } catch {
    // An unqualified path has no workspace origin in a tool part.
  }
}

function readTicket(value: unknown, fallbackId?: string): ConnectorTicket | undefined {
  const issue = asRecord(value);
  const id = ticketId(issue.identifier) ?? ticketId(issue.id) ?? fallbackId;

  return id ? { id, title: textValue(issue.title), url: externalUrl(issue.url) } : undefined;
}

function ergonActivity(call: ConnectorCall): ConnectorActivity | null {
  const { toolName, state } = call;
  // Partial tool args can contain a half-typed ticket ID or change a write from create to update.
  const input = asRecord(state === "input-streaming" ? undefined : call.input);
  const output = asRecord(state === "output-available" ? call.output : undefined);
  const error = textValue(output.error, 260);
  const status =
    state === "output-error" ||
    output.error ||
    output.isError === true ||
    output.ok === false ||
    output.success === false
      ? "failed"
      : state === "output-available"
        ? "done"
        : state === "input-available"
          ? "running"
          : "preparing";

  const query = textValue(input.query);
  const project = textValue(input.project);
  const list = Object.hasOwn(ERGON_LISTS, toolName) ? ERGON_LISTS[toolName] : undefined;
  const read = Object.hasOwn(ERGON_READS, toolName) ? ERGON_READS[toolName] : undefined;
  let action: Action;
  let ticket: ConnectorTicket | undefined;
  let tickets: ConnectorTicket[] = [];
  const details: string[] = [];

  if (list) {
    const items = output[list.field] ?? (Array.isArray(call.output) ? call.output : output.result);
    const searched = Boolean(query);

    action = {
      verb: searched ? "Searching" : "Listing",
      past: searched && Array.isArray(items) ? "Found" : searched ? "Searched" : "Listed",
      failure: searched ? "search" : "list",
      subject: list.plural,
    };

    if (status === "done" && Array.isArray(items)) {
      action.subject = `${items.length} ${items.length === 1 ? list.singular : list.plural}`;
      if (toolName === "ergon_list_issues") {
        tickets = items.flatMap((value) => readTicket(value) ?? []);
      }
    }
    if (project) action.subject += ` in ${project}`;
    if (query) details.push(`Search query “${query}”`);
    if (output.hasNextPage === true) details.push("More results are available in Ergon.");
  } else if (read) {
    action = { verb: "Reading", past: "Read", failure: "read", subject: `the ${read}` };
    if (toolName === "ergon_get_issue" || toolName === "ergon_get_issue_brief") {
      ticket = readTicket(output, ticketId(input.id));
    }
  } else if (toolName === "ergon_save_issue") {
    const updating = Boolean(textValue(input.id));

    action =
      state === "input-streaming"
        ? { verb: "Writing", past: "Saved", failure: "save", subject: "an issue", write: true }
        : updating
          ? {
              verb: "Updating",
              past: "Updated",
              failure: "update",
              subject: "an issue",
              write: true,
            }
          : {
              verb: "Creating",
              past: "Created",
              failure: "create",
              subject: "an issue",
              write: true,
            };
    ticket = readTicket(output, ticketId(input.id));
  } else if (toolName === "ergon_save_comment") {
    action = {
      verb: "Commenting",
      past: "Commented",
      failure: "comment",
      subject: "on an issue",
      write: true,
    };
    const issue = readTicket(output.issue);
    const id = issue?.id ?? ticketId(output.issueId) ?? ticketId(input.issueId);

    if (id) ticket = { id, url: issue?.url ?? externalUrl(output.issueUrl ?? output.url) };
    const body = textValue(output.body ?? input.body, 260);

    if (body && status === "done") details.push(body);
  } else if (toolName === "ergon_start_agent_run") {
    action = {
      verb: "Starting",
      past: "Started",
      failure: "start",
      subject: "an agent run",
      write: true,
    };
    const issue = ticketId(input.issue);

    if (issue) action.subject += ` for ${issue}`;
  } else {
    return null;
  }

  const title = ticket?.title ?? textValue(input.title);
  const issueState = textValue(output.status);

  if (title) details.push(title);
  if (issueState) details.push(`Issue status · ${issueState}`);
  if (status === "failed")
    details.push(error ?? textValue(call.errorText, 260) ?? "Ergon reported an error.");

  const subject = ticket
    ? toolName === "ergon_save_comment"
      ? `on ${ticket.id}`
      : toolName === "ergon_get_issue_brief"
        ? `the brief for ${ticket.id}`
        : ticket.id
    : action.subject;
  const verb =
    status === "done"
      ? action.past
      : status === "failed"
        ? `Couldn’t ${action.failure}`
        : action.verb;
  const summary = `${verb} ${subject}${status === "preparing" || status === "running" ? "…" : ""}`;

  return {
    connector: ERGON,
    verb: action.verb,
    status,
    write: Boolean(action.write),
    summary,
    ticket,
    tickets,
    details,
  };
}

export function resolveConnectorActivity(call: ConnectorCall): ConnectorActivity | null {
  const toolName = call.toolName.toLowerCase();

  if (toolName.startsWith("ergon_")) return ergonActivity({ ...call, toolName });

  return null;
}
