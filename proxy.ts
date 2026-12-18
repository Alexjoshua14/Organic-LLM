import type { AgentRequestDecision } from "@/lib/rate-limit/agent-account";

import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";

import { isAgentAccount, isAgentWriteRequest } from "@/lib/agent-account/agent-account";
import {
  isPausedStrataApiRequest,
  STRATA_PREVIEW_READ_ONLY_MESSAGE,
} from "@/lib/strata/preview-read-only";

// Require sign-in for product + APIs. Intentionally public (not listed here): `/`,
// `/blog(.*)`, `/privacy-and-security`, `/showcase(.*)` — add a pattern above when
// a new top-level app route should require auth.
const isProtectedRoute = createRouteMatcher([
  "/(api|trpc)(.*)",
  "/_next/server-actions(.*)",
  "/archetype(.*)",
  "/chat(.*)",
  "/introspection(.*)",
  "/plans(.*)",
  "/rabbitholes(.*)",
  "/release-notes(.*)",
  "/remy(.*)",
  "/sandbox(.*)",
  "/settings(.*)",
  "/speak(.*)",
  "/stage(.*)",
  "/status(.*)",
]);

/**
 * Make sure /api/webhooks stays public
 */

// Simple in-memory rate limiter (use Redis in production)
const rateLimitMap = new Map<string, number[]>();
const RATE_LIMIT_WINDOW = 60 * 1000; // 1 minute
const MAX_REQUESTS = 5; // 5 chats per minute

function chatMiddleware(request: NextRequest) {
  if (request.nextUrl.pathname === "/chat") {
    // Use x-forwarded-for header as a fallback since NextRequest.ip is not available
    const userId =
      request.headers.get("x-clerk-user-id") ||
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "unknown";
    const now = Date.now();

    // Clean old entries
    const requests = rateLimitMap.get(userId) || [];
    const recentRequests = requests.filter((time) => now - time < RATE_LIMIT_WINDOW);

    if (recentRequests.length >= MAX_REQUESTS) {
      // Redirect to home page if too many requests
      return NextResponse.redirect(new URL("/", request.url), { status: 302 });
    }

    recentRequests.push(now);
    rateLimitMap.set(userId, recentRequests);
  }

  return NextResponse.next();
}

export default clerkMiddleware(async (auth, req) => {
  // Create a base response we can mutate
  const res = NextResponse.next();

  // Exclude webhooks and cron jobs from Clerk protection. Schedulers carry no session, so every
  // route under /api/cron must check CRON_SECRET itself (see lib/cron/authorize-cron-request.ts).
  if (
    isProtectedRoute(req) &&
    !req.nextUrl.pathname.startsWith("/api/webhooks") &&
    !req.nextUrl.pathname.startsWith("/api/good-news/cron") &&
    !req.nextUrl.pathname.startsWith("/api/cron/")
  ) {
    await auth.protect();
  }

  if (isPausedStrataApiRequest(req.method, req.nextUrl.pathname)) {
    return NextResponse.json(
      { error: STRATA_PREVIEW_READ_ONLY_MESSAGE },
      { status: 423, headers: { "Cache-Control": "no-store" } }
    );
  }

  // Agent test accounts: a whole-account throttle before any route runs. Every other account
  // pays one Set lookup here.
  const { userId } = await auth();

  if (isAgentAccount(userId)) {
    // Loaded only for agents: the Redis client it builds must never affect anyone else's request.
    const { checkAgentAccountRequest } = await import("@/lib/rate-limit/agent-account");
    const decision = await checkAgentAccountRequest({
      clerkUserId: userId!,
      method: req.method,
      pathname: req.nextUrl.pathname,
    });

    if (!decision.ok) return agentDeniedResponse(req, decision);
  }

  return chatMiddleware(req);
});

function agentDeniedResponse(
  req: NextRequest,
  decision: Extract<AgentRequestDecision, { ok: false }>
): Response {
  const headers: Record<string, string> = { "Cache-Control": "no-store" };

  if (decision.retryAfter > 0) headers["Retry-After"] = String(decision.retryAfter);
  if (req.nextUrl.pathname.startsWith("/api/") || isAgentWriteRequest(req.method)) {
    return NextResponse.json(
      { error: decision.error, status: decision.status, code: decision.code },
      { status: decision.status, headers }
    );
  }

  return new NextResponse(decision.error, {
    status: decision.status,
    headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
  });
}

export const config = {
  matcher: [
    // Skip Next.js internals and all static files, unless found in search params
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    // Always run for API routes
    "/(api|trpc)(.*)",
  ],
};
