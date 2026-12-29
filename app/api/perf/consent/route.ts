import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { z } from "zod";

import { getSupabaseUserIdCached } from "@/data/supabase/profile-id-cache";
import {
  readPerfConsent,
  supportsLayoutShift,
  writePerfConsent,
} from "@/data/supabase/perf-metrics";
import { isSameOriginRequest } from "@/lib/perf/request-guard";
import { checkPerfLimit } from "@/lib/rate-limit/perf";

const BodySchema = z.union([
  z.object({ enabled: z.boolean() }).strict(),
  z.object({ enabled: z.literal(true), initial: z.literal(true) }).strict(),
]);

/**
 * GET /api/perf/consent — whether this account currently shares anonymous timings:
 * `{ state: "on" | "off" | "unset" | "unavailable" }`. Only the signed-in user's own choice, plus layout support when available.
 * PUT /api/perf/consent `{ enabled }` — turns sharing on or off for this account, going forward.
 * The first-visit notice sends `initial: true` to preserve any existing choice.
 * Past numbers are not touched: they carry no account key, so they cannot be traced back.
 */
export async function GET() {
  const { userId } = await auth();

  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const profile = await getSupabaseUserIdCached(userId);

  if (profile.error || !profile.data) return NextResponse.json({ state: "unavailable" });

  const state = await readPerfConsent(profile.data);
  const layout = state === "on" && (await supportsLayoutShift());

  return NextResponse.json(layout ? { state, layout } : { state }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function PUT(request: Request) {
  const { userId } = await auth();

  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isSameOriginRequest(request))
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { success } = await checkPerfLimit(userId);

  if (!success) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  const parsed = BodySchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });

  const profile = await getSupabaseUserIdCached(userId);

  if (profile.error || !profile.data) return NextResponse.json({ state: "unavailable" });

  const initial = "initial" in parsed.data;

  return NextResponse.json({
    state: await writePerfConsent(profile.data, parsed.data.enabled, initial),
  });
}
