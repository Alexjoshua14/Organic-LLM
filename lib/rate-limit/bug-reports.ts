import "server-only";

import { Ratelimit } from "@upstash/ratelimit";

import { BUG_REPORT_RATE_LIMIT } from "@/lib/rate-limit/catalog";
import { runLimiter } from "@/lib/rate-limit/run-limiter";
import { redis } from "@/lib/redis/redis";

const reportLimiter = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(BUG_REPORT_RATE_LIMIT.cap, BUG_REPORT_RATE_LIMIT.window),
  prefix: BUG_REPORT_RATE_LIMIT.prefix,
});

/** Shared across interactive, queued and delegated work. Never send on a timeout admission. */
export async function allowBugReport(profileId: string): Promise<boolean> {
  const result = await runLimiter("allowBugReport", () => reportLimiter.limit(profileId));

  return result.success && result.reason !== "timeout";
}
