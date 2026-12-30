import "server-only";

import type {
  TicketQuickViewIssue,
  TicketQuickViewPull,
  TicketQuickViewResult,
} from "@/lib/chat/ergon-ticket-quick-view-types";

import {
  extractGithubPullRefs,
  parseErgonTicketId,
  type GithubPullRef,
} from "@/lib/chat/ergon-ticket-id";
import { createGithubReadClient } from "@/lib/github/read-client";
import { githubRepoAllowed, loadGithubReadSettings } from "@/lib/github/policy";
import { callErgonTool } from "@/lib/llm/ergon-mcp-client";
import { ergonConfigForUser, type ErgonConfig, type ErgonConfigDeps } from "@/lib/llm/ergon-config";
import { checkExternalFetchLimit } from "@/lib/rate-limit/external-fetch";
import { sanitizeUntrustedText } from "@/lib/security/external-content/untrusted";

export type {
  TicketQuickViewIssue,
  TicketQuickViewPull,
  TicketQuickViewResult,
} from "@/lib/chat/ergon-ticket-quick-view-types";

export type TicketQuickViewDeps = ErgonConfigDeps & {
  callTool?: typeof callErgonTool;
  loadGithubSettings?: typeof loadGithubReadSettings;
  checkRateLimit?: typeof checkExternalFetchLimit;
  createGithubClient?: typeof createGithubReadClient;
  /**
   * Trusted server-side check that the signed-in user may spend the deployment's GitHub read
   * access (an admin). Omitted means no: linked PRs come back unverified and GitHub is not called.
   */
  canUseDeploymentGithub?: () => Promise<boolean>;
  /** How much of the ticket's text to return. Defaults to a glance, for the quick view. */
  overviewChars?: number;
};

const QUICK_VIEW_OVERVIEW_CHARS = 1_200;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function textField(value: unknown, limit: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = sanitizeUntrustedText(value, limit).trim();

  return cleaned.length > 0 ? cleaned : null;
}

function nameField(value: unknown): string | null {
  if (typeof value === "string") return textField(value, 120);
  const record = asRecord(value);

  return textField(record.name ?? record.displayName ?? record.email, 120);
}

function labelNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  const names: string[] = [];

  for (const entry of value) {
    const name =
      typeof entry === "string" ? textField(entry, 64) : nameField(asRecord(entry).name ?? entry);

    if (name && !names.includes(name)) names.push(name);
    if (names.length >= 12) break;
  }

  return names;
}

function collectTextBlobs(issue: Record<string, unknown>): string[] {
  const blobs: string[] = [];
  const push = (value: unknown) => {
    if (typeof value === "string" && value.trim()) blobs.push(value);
  };

  push(issue.description);
  push(issue.overview);
  push(issue.body);

  for (const key of ["links", "urls", "attachments", "relations", "pullRequests", "prs"] as const) {
    const list = issue[key];

    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (typeof entry === "string") push(entry);
      else {
        const row = asRecord(entry);

        push(row.url);
        push(row.href);
        push(row.htmlUrl);
        push(row.target);
      }
    }
  }

  const comments = issue.comments;

  if (Array.isArray(comments)) {
    for (const comment of comments.slice(0, 40)) {
      push(asRecord(comment).body);
      push(asRecord(comment).text);
    }
  }

  return blobs;
}

function buildOpenUrl(config: ErgonConfig, issue: Record<string, unknown>, id: string): string {
  const raw = typeof issue.url === "string" ? issue.url.trim() : "";

  if (raw.startsWith("/issue/")) return `${config.url}${raw}`;

  try {
    const url = new URL(raw);

    if (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password &&
      url.origin === new URL(config.url).origin
    ) {
      return url.href;
    }
  } catch {
    // Fall through to a workspace-relative path built from the validated id.
  }

  return `${config.url}/issue/${encodeURIComponent(id)}`;
}

function toIssue(
  config: ErgonConfig,
  id: string,
  raw: Record<string, unknown>,
  overviewChars: number
): TicketQuickViewIssue {
  const priorityRaw = raw.priority;
  const priority =
    typeof priorityRaw === "number" ? String(priorityRaw) : textField(priorityRaw, 32);

  return {
    id,
    title: textField(raw.title, 240) ?? id,
    status: textField(raw.status ?? raw.state, 64),
    overview: textField(raw.description ?? raw.overview ?? raw.body, overviewChars),
    project: nameField(raw.project ?? raw.team),
    assignee: nameField(raw.assignee),
    priority,
    dueDate: textField(raw.dueDate ?? raw.due_date, 32),
    labels: labelNames(raw.labels ?? raw.tags),
    openUrl: buildOpenUrl(config, raw, id),
  };
}

async function resolvePulls(
  ownerId: string,
  refs: GithubPullRef[],
  deps: TicketQuickViewDeps
): Promise<TicketQuickViewPull[]> {
  if (refs.length === 0) return [];

  const settings = (deps.loadGithubSettings ?? loadGithubReadSettings)();
  const checkRate = deps.checkRateLimit ?? checkExternalFetchLimit;
  const createClient = deps.createGithubClient ?? createGithubReadClient;
  const results: TicketQuickViewPull[] = [];
  let deploymentAccess: Promise<boolean> | null = null;
  // The deployment token can read private repositories, so only a trusted admin check may
  // unlock it. Fails closed when the check is missing or throws.
  const hasDeploymentAccess = () => {
    deploymentAccess ??= Promise.resolve()
      .then(() => deps.canUseDeploymentGithub?.() ?? false)
      .then(
        (allowed) => allowed === true,
        () => false
      );

    return deploymentAccess;
  };

  for (const ref of refs.slice(0, 8)) {
    const base: TicketQuickViewPull = {
      owner: ref.owner,
      repo: ref.repo,
      number: ref.number,
      url: ref.url,
      verified: false,
    };

    if (!settings.enabled || !githubRepoAllowed(settings, ref.owner, ref.repo)) {
      results.push(base);
      continue;
    }

    if (!(await hasDeploymentAccess())) {
      results.push(base);
      continue;
    }

    const limit = await checkRate(ownerId);

    if (!limit.success) {
      results.push(base);
      continue;
    }

    try {
      const client = createClient({ token: settings.token });
      const pull = await client.pull(ref.owner, ref.repo, ref.number);

      results.push({
        ...base,
        verified: true,
        title: sanitizeUntrustedText(pull.title, 200) || undefined,
        state: pull.state,
        draft: pull.draft,
      });
    } catch {
      results.push(base);
    }
  }

  return results;
}

/**
 * Load a signed-in user's Ergon issue for the chat quick-view. Read-only; never returns tokens
 * or raw backend errors.
 */
export async function loadTicketQuickView(
  ownerId: string,
  rawId: unknown,
  deps: TicketQuickViewDeps = {}
): Promise<TicketQuickViewResult> {
  const id = parseErgonTicketId(rawId);

  if (!id) {
    return { ok: false, code: "invalid", message: "That doesn’t look like an Ergon ticket id." };
  }

  if (!ownerId.trim()) {
    return { ok: false, code: "unauthorized", message: "Sign in to view Ergon tickets." };
  }

  const config = await ergonConfigForUser(ownerId, "reads", deps);

  if (!config) {
    return {
      ok: false,
      code: "disconnected",
      message: "Connect Ergon in Settings → Connectors to open ticket details.",
    };
  }

  if (!config.scopes.includes("read") && !config.scopes.includes("write")) {
    return {
      ok: false,
      code: "denied",
      message: "This Ergon connection can’t read tickets.",
    };
  }

  let payload: unknown;

  try {
    payload = await (deps.callTool ?? callErgonTool)({
      config,
      name: "get_issue",
      input: { id, includeComments: true },
    });
  } catch {
    return {
      ok: false,
      code: "error",
      message: "Ergon didn’t respond. Try again in a moment.",
    };
  }

  const record = asRecord(payload);

  if (record.error || record.isError === true) {
    const message = textField(record.error, 160)?.toLowerCase() ?? "";

    if (message.includes("not found") || message.includes("404")) {
      return { ok: false, code: "not_found", message: `Ergon has no ticket ${id}.` };
    }
    if (message.includes("forbidden") || message.includes("denied") || message.includes("403")) {
      return { ok: false, code: "denied", message: "Ergon denied access to this ticket." };
    }

    return {
      ok: false,
      code: "error",
      message: "Couldn’t load this ticket from Ergon.",
    };
  }

  const issueId = parseErgonTicketId(record.identifier ?? record.id) ?? id;

  if (Object.keys(record).length === 0) {
    return { ok: false, code: "not_found", message: `Ergon has no ticket ${id}.` };
  }

  const issue = toIssue(config, issueId, record, deps.overviewChars ?? QUICK_VIEW_OVERVIEW_CHARS);
  const pullRequests = await resolvePulls(
    ownerId,
    extractGithubPullRefs(...collectTextBlobs(record)),
    deps
  );

  return { ok: true, issue, pullRequests };
}
