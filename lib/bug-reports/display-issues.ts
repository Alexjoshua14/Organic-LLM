import "server-only";

import { randomUUID } from "node:crypto";

import { z } from "zod";

import {
  AppVersion,
  bugIntakeConfigured,
  deliver,
  ExecutionMode,
  Surface,
  type BugReportContext,
  type Delivery,
} from "./intake";

import { APP_VERSION } from "@/lib/app-version";
import { redis } from "@/lib/redis/redis";

/** One report per issue, person and app version in this window. */
const REPEAT_WINDOW_SECONDS = 7 * 24 * 60 * 60;
const CLAIM_PREFIX = "organic-display-issue";

/** Closed choices only. The receiver has the wording and a sample-data recipe for each one. */
export const DisplayIssueInput = z.strictObject({
  component: z
    .enum([
      "diagram",
      "gen_ui_card",
      "activity_card",
      "message",
      "conversation_scroll",
      "composer",
      "navigation",
      "voice_controls",
    ])
    .describe("The part of Organic the user pointed at."),
  symptom: z
    .enum([
      "missing_content",
      "wrong_content",
      "overlap_or_cut_off",
      "hard_to_read",
      "unexpected_movement",
      "not_responding",
      "stuck_loading",
    ])
    .describe("What the user saw."),
  trigger: z
    .enum(["on_open", "on_select", "on_scroll", "on_type", "on_resize", "during_reply", "unknown"])
    .describe("When it happened. Use unknown unless the user said."),
  impact: z.enum(["blocked", "partial", "cosmetic"]),
});

export type DisplayIssue = z.infer<typeof DisplayIssueInput>;

/** What the server itself saw in this run, never the model's account of it. */
export type DisplayToolOutcome = "completed" | "failed" | "not_observed";

const DisplayReport = DisplayIssueInput.extend({
  version: z.literal(3),
  kind: z.literal("display_issue"),
  reportId: z.uuidv4(),
  evidence: z.strictObject({
    source: z.literal("user_observation"),
    toolOutcome: z.enum(["completed", "failed", "not_observed"]),
  }),
  system: z.strictObject({ appVersion: AppVersion, surface: Surface, mode: ExecutionMode }),
});

export type DisplayIssueStatus = Delivery | "already_sent";

/**
 * Something the user saw, even though every tool succeeded. The claim outlives the turn, so
 * mentioning the same glitch again does not file it twice.
 */
export async function submitDisplayIssue(
  context: BugReportContext,
  issue: DisplayIssue,
  toolOutcome: DisplayToolOutcome,
  signal?: AbortSignal
): Promise<DisplayIssueStatus> {
  const report = DisplayReport.safeParse({
    ...issue,
    version: 3,
    kind: "display_issue",
    reportId: randomUUID(),
    evidence: { source: "user_observation", toolOutcome },
    system: {
      appVersion: APP_VERSION,
      surface: context.experience ?? "chat",
      mode: context.mode ?? "interactive",
    },
  });

  if (!report.success || !bugIntakeConfigured() || !context.sbUserId || signal?.aborted) {
    return "not_sent";
  }

  // The trigger is left out: the same glitch is often described less exactly the second time.
  const claim = [CLAIM_PREFIX, context.sbUserId, APP_VERSION, issue.component, issue.symptom].join(
    ":"
  );

  try {
    const claimed = await redis.set(claim, "unconfirmed", { nx: true, ex: REPEAT_WINDOW_SECONDS });

    if (claimed !== "OK") {
      return (await redis.get(claim)) === "sent" ? "already_sent" : "unconfirmed";
    }
  } catch {
    // Without the claim a repeat could be filed twice, so nothing is sent.
    return "not_sent";
  }

  const delivery = await deliver(context.sbUserId, report.data, signal);

  try {
    if (delivery === "sent") await redis.set(claim, "sent", { ex: REPEAT_WINDOW_SECONDS });
    else if (delivery === "not_sent") await redis.del(claim);
  } catch {
    // A stale claim only delays a repeat. It never changes what happened to this report.
  }

  return delivery;
}
