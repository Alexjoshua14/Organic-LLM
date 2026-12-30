import { z } from "zod";

import { readBugReportConsent, writeBugReportConsent } from "@/data/supabase/agent-bug-reports";
import { requireAdmin } from "@/lib/admin/require-admin";
import { bugIntakeConfigured } from "@/lib/bug-reports/intake";
import { isSameOriginRequest } from "@/lib/perf/request-guard";

const Preference = z.strictObject({ enabled: z.boolean() });
const headers = { "Cache-Control": "private, no-store" };

function settingsAdmin(request: Request) {
  return requireAdmin({ expectedSessionId: request.headers.get("x-organic-session-id") });
}

export async function GET(request: Request) {
  const admin = await settingsAdmin(request);

  if (!admin) return new Response(null, { status: 403, headers });

  const enabled = await readBugReportConsent(admin.sbUserId).catch(() => null);

  return Response.json({ enabled, configured: bugIntakeConfigured() }, { headers });
}

export async function PUT(request: Request) {
  if (!isSameOriginRequest(request)) return new Response(null, { status: 403, headers });
  const admin = await settingsAdmin(request);

  if (!admin) return new Response(null, { status: 403, headers });

  const preference = Preference.safeParse(await request.json().catch(() => null));

  if (!preference.success) return new Response(null, { status: 400, headers });

  // Users can still revoke their choice during an outage or credential rotation.
  const { enabled } = preference.data;
  const configured = bugIntakeConfigured();

  if (enabled && !configured) return new Response(null, { status: 503, headers });
  const saved = await writeBugReportConsent(admin.sbUserId, enabled).catch(() => false);

  if (!saved) return new Response(null, { status: 503, headers });

  return Response.json({ enabled, configured }, { headers });
}
