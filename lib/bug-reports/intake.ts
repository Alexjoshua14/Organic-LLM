import "server-only";

import { randomUUID } from "node:crypto";

import { z } from "zod";

import { canReportOrganicBug } from "@/data/supabase/agent-bug-reports";
import { APP_VERSION } from "@/lib/app-version";
import { CHAT_EXPERIENCES, type ChatExperience } from "@/lib/chat/chat-experience";
import { allowBugReport } from "@/lib/rate-limit/bug-reports";
import { DEFAULT_ERGON_BASE_URL } from "@/lib/schemas/ergon-connection";

// The dedicated receiver has a verification recipe for every supported operation.
// Never derive this URL or any credential from the user's Ergon connection.
const BUG_INTAKE_URL = `${DEFAULT_ERGON_BASE_URL}/api/intake/bugs`;
const SEND_TIMEOUT_MS = 5_000;

export const REPORTABLE_OPERATIONS = [
  "search_memories",
  "list_recent_memories",
  "commit_memory",
  "get_more_chat_history",
  "get_full_chat_history",
  "get_messages_from_date",
  "make_mermaid_diagram",
  "render_gen_ui",
  "web_search",
  "research_search",
  "research_read",
  "research_publish",
  "list_rabbit_holes",
  "search_rabbit_holes",
  "create_rabbit_hole",
  "create_rabbit_hole_node",
  "search_strata_pages",
  "manage_tasks",
] as const;

export const BugReportInput = z.strictObject({
  operation: z.enum(REPORTABLE_OPERATIONS),
  impact: z.enum(["blocked", "partial", "recovered"]),
});

const Evidence = z.strictObject({
  failure: z.enum(["returned_error", "exception", "timeout", "invalid_result", "server_error"]),
  occurrences: z.number().int().min(1).max(10),
});

export const ExecutionMode = z.enum(["interactive", "queued", "worker"]);

export const AppVersion = z.string().regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/);
export const Surface = z.enum(["chat", ...CHAT_EXPERIENCES]);

const Report = BugReportInput.extend({
  version: z.literal(1),
  reportId: z.uuidv4(),
  evidence: Evidence,
  system: z.strictObject({
    appVersion: AppVersion,
    surface: Surface,
    mode: ExecutionMode,
  }),
});

export type BugEvidence = z.infer<typeof Evidence>;
export type BugReportContext = {
  sbUserId: string;
  experience?: ChatExperience;
  mode?: z.infer<typeof ExecutionMode>;
};

function intakeToken() {
  const token = process.env.ERGON_BUG_INTAKE_TOKEN?.trim();

  return token && /^ebg_[\w-]{43}$/.test(token) ? token : null;
}

export function bugIntakeConfigured() {
  return intakeToken() !== null;
}

export async function bugReportingEnabled(profileId: string) {
  return bugIntakeConfigured() && canReportOrganicBug(profileId);
}

/** `unconfirmed`: the request left Organic, and nothing proves whether it was filed. */
export type Delivery = "sent" | "not_sent" | "unconfirmed";

/** No arbitrary text, identity or provider response crosses the reporting boundary. */
export async function submitBugReport(
  context: BugReportContext,
  input: z.infer<typeof BugReportInput>,
  evidence: BugEvidence,
  signal?: AbortSignal
): Promise<boolean> {
  const report = Report.safeParse({
    version: 1,
    reportId: randomUUID(),
    operation: input.operation,
    impact: input.impact,
    evidence,
    system: {
      appVersion: APP_VERSION,
      surface: context.experience ?? "chat",
      mode: context.mode ?? "interactive",
    },
  });

  if (!report.success || !bugIntakeConfigured() || !context.sbUserId) return false;
  if (evidence.failure === "invalid_result" && input.operation !== "make_mermaid_diagram")
    return false;

  return (await deliver(context.sbUserId, report.data, signal)) === "sent";
}

/** Callers validate the envelope. Consent, admin access and the credential are checked here. */
export async function deliver(
  profileId: string,
  report: object,
  signal?: AbortSignal
): Promise<Delivery> {
  let requested = false;

  try {
    if (!(await allowBugReport(profileId))) return "not_sent";
    // A tool can outlive an opt-in, an admin grant or a secret rotation.
    if (!(await canReportOrganicBug(profileId))) return "not_sent";
    const token = intakeToken();

    if (!token || signal?.aborted) return "not_sent";
    const timeout = AbortSignal.timeout(SEND_TIMEOUT_MS);

    requested = true;
    const response = await fetch(BUG_INTAKE_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(report),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });

    // An unconfirmed write is never retried, read back, logged or passed to the model.
    void response.body?.cancel().catch(() => {});

    if (response.status === 204) return "sent";

    // Only a refusal proves that nothing was filed.
    return response.status >= 400 && response.status < 500 ? "not_sent" : "unconfirmed";
  } catch {
    return requested ? "unconfirmed" : "not_sent";
  }
}
