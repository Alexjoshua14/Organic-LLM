import { ERGON_TICKET_READ_TOOLS } from "@/lib/llm/ergon-read-tools";
import { models } from "@/lib/schemas/chat-models";
import { computeUsageCostUsd } from "@/lib/rate-limit/llm-cost";

export const JEV_READ_APPROVAL_USD = 0.5;

const READ_TOOLS = new Set([
  "read_ergon",
  "search_ergon_tickets",
  ...ERGON_TICKET_READ_TOOLS,
  "list_rabbit_holes",
  "search_rabbit_holes",
  "get_rabbit_hole",
  "get_rabbit_hole_node",
  "get_rabbit_hole_node_section",
  "search_strata_pages",
  "navigate_to_strata_page",
  "read_strata_page",
  "read_jev_stage",
  "fetch_recipe",
  "read_wine_list",
  "search_memories",
  "web_search",
]);

function fields(input: unknown): Record<string, unknown> {
  return input && typeof input === "object" ? (input as Record<string, unknown>) : {};
}

function isRead(toolName: string, input: Record<string, unknown>) {
  return (
    READ_TOOLS.has(toolName) ||
    (toolName === "manage_tasks" && input.command === "LIST_TASKS") ||
    (toolName === "prep_plan" && ["LIST_WEEK", "LIST_LIBRARY"].includes(String(input.command))) ||
    (toolName === "mise_plan" && fields(input.command).type === "SHOW_VIEW")
  );
}

function mentioned(message: string, value: unknown): boolean {
  return typeof value === "string" && value.length > 0 && message.includes(value.toLowerCase());
}

function namesErgonIssue(message: string, id: unknown): id is string {
  const issues = new Set(message.match(/\b[a-z][a-z0-9]*-\d+\b/g));

  return typeof id === "string" && issues.size === 1 && issues.has(id.toLowerCase());
}

/** An embedded command in an explanation, quote or hypothetical grants no authority. */
function directWriteCommand(message: string) {
  const text = message
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^jev,? /, "")
    .replace(/^please,? /, "");
  const addressed = /^(?:can|could|will|would) you /.exec(text);
  // "Could you move …?" is a request. "Move …?" needs confirmation.
  const command = addressed
    ? text.slice(addressed[0].length).replace(/\?$/, "")
    : text.replace(/^(?:i want|i need|i'd like|i would like) you to /, "");

  if (
    /[?？]|[.!] |\b(?:don't|not|never|without|if|unless|once|when|until|or|whether)\b/.test(
      command
    ) ||
    /\b(?:should (?:i|we)|how (?:do|would|can))\b/.test(command)
  ) {
    return null;
  }

  return command
    .replace(/^please,? /, "")
    .replace(/[.!]$/, "")
    .replace(/,? (?:please|now)$/, "");
}

// "Update me on …" can begin with a write verb and name both the issue and the
// desired state. Require the issue and destination to form the actual instruction.
function requestsIssueUpdate(command: string, id: string, state: unknown) {
  const action = /^(update|move|set|mark|rename|assign|close|reopen|change|label|put) (.+)$/.exec(
    command
  );

  if (!action) return false;
  const [, verb, subject] = action;
  const field =
    typeof state === "string"
      ? /^(?:the )?(?:status|state) (?:of|for) /
      : /^(?:the )?(?:title|description|priority|assignee|labels?) (?:of|for) /;
  const target = subject.replace(field, "").replace(/^(?:the )?(?:ergon )?(?:ticket|issue) /, "");

  if (!target.startsWith(id.toLowerCase())) return false;
  if (typeof state !== "string") return true;
  if (["rename", "assign", "label"].includes(verb)) return false;

  const destination = target
    .slice(id.length)
    .replace(/^(?:'s)?(?: (?:status|state))?(?: to| into| as)? /, "");
  const value = state.toLowerCase();

  return [value, `"${value}"`, `'${value}'`, `“${value}”`].includes(destination);
}

function isRoutineWrite(toolName: string, input: Record<string, unknown>, message: string) {
  const command = directWriteCommand(message);

  if (!command) return false;
  switch (toolName) {
    case "ergon_save_issue": {
      if (Array.isArray(input.clearFields) && input.clearFields.length > 0) return false;
      if (/^(?:canceled|cancelled|duplicate|archived)$/i.test(String(input.state))) return false;
      const changed = Object.entries(input).filter(([key, value]) => key !== "id" && value != null);
      const namedChanges = changed.every(([, value]) =>
        Array.isArray(value)
          ? value.every((entry) => mentioned(message, String(entry)))
          : mentioned(message, String(value))
      );

      return input.id
        ? changed.length > 0 &&
            namedChanges &&
            namesErgonIssue(message, input.id) &&
            requestsIssueUpdate(command, input.id, input.state)
        : typeof input.title === "string" &&
            /\b(?:ergon|ticket|issue)\b/.test(message) &&
            /^(?:create|file|open|add|log|make|write) /.test(command) &&
            changed.every(
              ([key, value]) =>
                ["title", "description"].includes(key) || mentioned(message, String(value))
            );
    }
    case "ergon_save_comment":
      return (
        namesErgonIssue(message, input.issueId) &&
        mentioned(message, input.body) &&
        /^(?:comment|post) /.test(command)
      );
    case "create_rabbit_hole":
      return (
        /\brabbit[ -]?hole\b/.test(message) &&
        /^(?:create|start|make|open|turn|explore) /.test(command)
      );
    case "create_rabbit_hole_node":
      return (
        /\brabbit[ -]?hole\b/.test(message) &&
        /^(?:branch|extend|add) /.test(command) &&
        mentioned(message, input.sessionId)
      );
    case "create_strata_page":
      return /\bstrata\b/.test(message) && /^(?:create|make|start|add) /.test(command);
    case "rename_strata_page":
      return (
        /\bstrata\b/.test(message) &&
        mentioned(message, input.pageId) &&
        mentioned(message, input.title) &&
        command.startsWith("rename ")
      );
    case "mise_plan":
      return (
        fields(input.command).type === "INITIATE_PLAN" &&
        !input.remyThreadId &&
        /\b(?:remy|event|dinner party|gathering)\b/.test(message) &&
        /^(?:create|start|make) /.test(command)
      );
    case "manage_tasks":
      return (
        input.command === "CREATE_TASKS" &&
        Array.isArray(input.tasks) &&
        input.tasks.length === 1 &&
        /\b(?:task|to[ -]?do)\b/.test(message) &&
        /^(?:create|make|add) /.test(command)
      );
    default:
      return false;
  }
}

/** Preflight uses a bounded result allowance and includes processing in the next model step. */
function estimateReadCost(model: string, toolName: string, input: Record<string, unknown>) {
  const fullDocument =
    toolName === "read_strata_page" ||
    (toolName === "read_ergon" && input.action === "get_document") ||
    ["article", "full"].includes(String(input.detail));
  const resultTokens = fullDocument ? 8000 : toolName === "web_search" ? 5000 : 3000;
  const modelCost = computeUsageCostUsd(model, {
    inputTokens: resultTokens + 2000,
    outputTokens: fullDocument ? 1600 : 400,
  });
  const extractionCost =
    toolName === "read_wine_list"
      ? computeUsageCostUsd(models.anthropic.sonnet.id, { inputTokens: 4500, outputTokens: 2000 })
      : 0;

  return modelCost + extractionCost;
}

export function createJevApprovalPolicy(model: string, userRequest: string) {
  let estimatedReadSpend = 0;
  let routineWriteReserved = false;
  const message = userRequest.toLowerCase().replaceAll("’", "'");

  return (toolName: string, rawInput: unknown, appTool: boolean) => {
    const input = fields(rawInput);

    if (isRead(toolName, input)) {
      estimatedReadSpend += estimateReadCost(model, toolName, input);
      if (estimatedReadSpend > JEV_READ_APPROVAL_USD) {
        return {
          reason: "The reads needed for this request are estimated to exceed $0.50 in token usage.",
          estimatedUsd: estimatedReadSpend,
        };
      }

      return null;
    }
    if (!appTool) return null;
    if (!routineWriteReserved && isRoutineWrite(toolName, input, message)) {
      routineWriteReserved = true;

      return null;
    }

    return { reason: "This change needs your review before Jev applies it.", estimatedUsd: null };
  };
}

const APPROVAL_TITLES: Record<string, string> = {
  ergon_save_issue: "Save Ergon ticket",
  ergon_save_comment: "Post Ergon comment",
  create_rabbit_hole: "Create rabbit hole",
  create_rabbit_hole_node: "Branch rabbit hole",
  manage_tasks: "Manage personal tasks",
  prep_plan: "Change weekly meal plan",
  mise_plan: "Change Remy event plan",
  replace_strata_section: "Replace Strata section",
};

export function jevApprovalTitle(toolName: string) {
  const label = APPROVAL_TITLES[toolName] ?? toolName.replaceAll("_", " ");

  return label[0].toUpperCase() + label.slice(1);
}

export function jevApprovalDetail(input: unknown) {
  // Show the complete proposed arguments by default. The card scrolls for large edits.
  return JSON.stringify(input, null, 2) ?? "";
}

/** An approval can add context. An edit needs a fresh proposal with its own exact arguments. */
export function requestsApprovalRevision(note: string | undefined) {
  return (
    !!note &&
    /(?:^|[.!?]\s+)(?:actually\b|instead\b|(?:please )?(?:do not|don't|change|replace|switch)\b)|\bbut (?:use|change|replace|switch|make)\b/i.test(
      note.trim()
    )
  );
}
