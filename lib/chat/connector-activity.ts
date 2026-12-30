type ConnectorIdentity = { id: string; name: string };

export type ConnectorCall = {
  toolName: string;
  state: "input-streaming" | "input-available" | "output-available" | "output-error";
  input?: unknown;
  output?: unknown;
  errorText?: string;
  /**
   * The reply this call belongs to has stopped streaming. A call still without a result then
   * never got one: its outcome is unknown, not "running".
   */
  streamEnded?: boolean;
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

/** What a finished call covered, so calls of the same kind can be summarized together. */
export type ConnectorTally = {
  /** Calls with the same kind share one summary clause. */
  kind: string;
  past: string;
  singular: string;
  plural: string;
  /** One key per item; undefined when the item has no id and can only be counted. */
  keys: (string | undefined)[];
  /** Lists always show a number. Reads and writes name their tickets while there are few. */
  counted: boolean;
  scope?: string;
};

export type ConnectorActivity = {
  connector: ConnectorIdentity;
  verb: Action["verb"];
  /** `unconfirmed`: the call never reported back (stream ended, or no proof of success). */
  status: "preparing" | "running" | "done" | "failed" | "unconfirmed";
  write: boolean;
  summary: string;
  ticket?: ConnectorTicket;
  tickets: ConnectorTicket[];
  details: string[];
  /** Present only for confirmed results. */
  tally?: ConnectorTally;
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
  ergon_list_reminders: { field: "reminders", singular: "reminder", plural: "reminders" },
};
const ERGON_FOLLOW_UP_WRITES: Record<string, Action> = {
  ergon_set_reminder: {
    verb: "Writing",
    past: "Set",
    failure: "set",
    subject: "a reminder",
    write: true,
  },
  ergon_cancel_reminder: {
    verb: "Updating",
    past: "Canceled",
    failure: "cancel",
    subject: "a reminder",
    write: true,
  },
  ergon_save_checkpoint: {
    verb: "Writing",
    past: "Saved",
    failure: "save",
    subject: "a checkpoint",
    write: true,
  },
};
const ERGON_READS: Record<string, string> = {
  ergon_get_issue: "issue",
  ergon_get_issue_brief: "issue brief",
  ergon_get_document: "document",
  ergon_get_clause: "clause",
  ergon_get_agent_run: "agent run",
  ergon_resume_checkpoint: "checkpoint",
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

export function externalUrl(value: unknown): string | undefined {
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
  let status: ConnectorActivity["status"] =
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

  // Ergon answered, or failed to, without the read-back confirming the write.
  if (asRecord(output.receipt).status === "pending") status = "unconfirmed";

  // A call still pending after its reply ended never got an answer; for a write, the change
  // may or may not have landed in Ergon.
  if (call.streamEnded && (status === "preparing" || status === "running")) {
    status = "unconfirmed";
  }

  const query = textValue(input.query);
  const project = textValue(input.project);
  const requestedTitle = textValue(input.title);
  const list = Object.hasOwn(ERGON_LISTS, toolName) ? ERGON_LISTS[toolName] : undefined;
  const read = Object.hasOwn(ERGON_READS, toolName) ? ERGON_READS[toolName] : undefined;
  let action: Action;
  let ticket: ConnectorTicket | undefined;
  let tickets: ConnectorTicket[] = [];
  let tally: ConnectorTally | undefined;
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
      tally = {
        kind: toolName,
        past: action.past,
        singular: list.singular,
        plural: list.plural,
        keys: items.map((value) => readTicket(value)?.id ?? textValue(asRecord(value).id)),
        counted: true,
        scope: project ? ` in ${project}` : undefined,
      };
    }
    if (project) action.subject += ` in ${project}`;
    if (query) details.push(`Search query “${query}”`);
    if (output.hasNextPage === true) details.push("More results are available in Ergon.");
  } else if (read) {
    action = { verb: "Reading", past: "Read", failure: "read", subject: `the ${read}` };
    if (toolName === "ergon_get_issue" || toolName === "ergon_get_issue_brief") {
      ticket = readTicket(output, ticketId(input.id));
    } else if (toolName === "ergon_resume_checkpoint") {
      ticket = readTicket(output, ticketId(input.issue) ?? ticketId(output.issue));
    }
  } else if (toolName === "ergon_save_issue") {
    if (textValue(input.id)) {
      action = {
        verb: "Updating",
        past: "Updated",
        failure: "update",
        subject: "an issue",
        write: true,
      };
    } else if (requestedTitle) {
      action = {
        verb: "Creating",
        past: "Created",
        failure: "create",
        subject: "an issue",
        write: true,
      };
    } else {
      action = {
        verb: "Writing",
        past: "Saved",
        failure: "save",
        subject: "an issue",
        write: true,
      };
    }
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
    // Only a run id confirms a start. An empty or plain-text response proves nothing.
    const run = asRecord(output.run);
    const runId = textValue(output.runId ?? output.id ?? run.id ?? run.runId, 80);

    if (status === "done" && !runId) status = "unconfirmed";
    if (runId && status === "done") details.push(`Run ${runId}`);
  } else if (Object.hasOwn(ERGON_FOLLOW_UP_WRITES, toolName)) {
    action = { ...ERGON_FOLLOW_UP_WRITES[toolName]! };
    if (output.unconfirmed === true) status = "unconfirmed";
    const issue = ticketId(input.issue);

    if (issue) action.subject += ` on ${issue}`;
    const when = textValue(output.remindAtLocal);

    if (when && status === "done") details.push(when);
  } else {
    return null;
  }

  if (status === "done" && !tally && ticket) {
    tally = {
      kind: action.past,
      past: toolName === "ergon_save_comment" ? `${action.past} on` : action.past,
      singular: "issue",
      plural: "issues",
      keys: [ticket.id],
      counted: false,
    };
  } else if (status === "done" && read && !ticket) {
    tally = {
      kind: toolName,
      past: action.past,
      singular: read,
      plural: `${read}s`,
      keys: [textValue(input.id)],
      counted: true,
    };
  }

  const title = ticket?.title ?? requestedTitle;
  const issueState = textValue(output.status);

  if (title) details.push(title);
  if (issueState) details.push(`Issue status · ${issueState}`);
  if (status === "failed")
    details.push(error ?? textValue(call.errorText, 260) ?? "Ergon reported an error.");
  if (status === "unconfirmed") {
    details.push(
      action.write
        ? "Ergon never confirmed this. Check Ergon before retrying, so it isn't done twice."
        : "The reply ended before Ergon answered."
    );
  }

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
  const summary =
    status === "unconfirmed"
      ? `${verb} ${subject} · not confirmed`
      : `${verb} ${subject}${status === "preparing" || status === "running" ? "…" : ""}`;

  return {
    connector: ERGON,
    verb: action.verb,
    status,
    write: Boolean(action.write),
    summary,
    ticket,
    tickets,
    details,
    tally,
  };
}

export function resolveConnectorActivity(call: ConnectorCall): ConnectorActivity | null {
  const toolName = call.toolName.toLowerCase();

  if (toolName.startsWith("ergon_")) return ergonActivity({ ...call, toolName });

  return null;
}
