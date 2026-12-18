import "server-only";

import { createHash } from "node:crypto";

import { Ratelimit } from "@upstash/ratelimit";

const RATE_LIMIT_TIMEOUT_MS = 2_000;

export type ChronosRepositoryLimiter = (subject: string) => Promise<{
  success: boolean;
  reset: number;
  reason?: string;
}>;

let limiter: Ratelimit | undefined;

export const limitChronosRepositoryRead: ChronosRepositoryLimiter = async (subject) => {
  if (
    !process.env.UPSTASH_REDIS_REST_URL?.trim() ||
    !process.env.UPSTASH_REDIS_REST_TOKEN?.trim()
  ) {
    throw new Error("Chronos repository limiter is unavailable");
  }

  if (!limiter) {
    const { redis } = await import("@/lib/redis/redis");

    limiter ??= new Ratelimit({
      redis,
      prefix: "ratelimit:chronos:repository",
      limiter: Ratelimit.slidingWindow(12, "1 h"),
      timeout: RATE_LIMIT_TIMEOUT_MS,
      analytics: false,
    });
  }

  return limiter.limit(createHash("sha256").update(subject).digest("hex"));
};
