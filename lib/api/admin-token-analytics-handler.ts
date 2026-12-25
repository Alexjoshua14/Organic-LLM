import type { AdminContext } from "@/lib/admin/require-admin";
import type { TokenBucket, ProfileQuery, ProfileBreakdown } from "@/lib/usage/token-analytics";

import { z } from "zod";

import { USAGE_SURFACES } from "@/lib/usage/surfaces";
import { PROFILE_PAGE_SIZE } from "@/lib/usage/token-analytics";

const days = z.enum(["7", "30", "90"]).default("30");
// Keep a drill-down on the same snapshot as its app totals. A refresh gets a new end time.
const until = z.iso.datetime().optional();
const AnalyticsQuery = z.discriminatedUnion("scope", [
  z.strictObject({ scope: z.literal("self"), days, until }),
  z.strictObject({ scope: z.literal("app"), days, until }),
  z.strictObject({ scope: z.literal("profile"), ownerId: z.uuid(), days, until }),
  z.strictObject({
    scope: z.literal("profiles"),
    days,
    until,
    surface: z.enum([...USAGE_SURFACES, "strata"]).optional(),
    model: z.string().trim().min(1).max(256).optional(),
    offset: z
      .string()
      .regex(/^(0|[1-9]\d{0,5})$/)
      .default("0")
      .transform(Number)
      .refine((n) => n % PROFILE_PAGE_SIZE === 0),
  }),
]);

export function createTokenAnalyticsHandler(deps: {
  requireAdmin(): Promise<AdminContext | null>;
  read(owner: string | null, start: string, end: string): Promise<TokenBucket[]>;
  readProfiles(query: ProfileQuery): Promise<ProfileBreakdown>;
  now?: () => Date;
}) {
  return async (req: Request) => {
    const json = (body: unknown, status = 200) =>
      Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
    const admin = await deps.requireAdmin().catch(() => null);

    if (!admin?.sbUserId) return json({ error: "Forbidden" }, 403);

    const params = new URL(req.url).searchParams;
    const parsed = AnalyticsQuery.safeParse({ scope: "self", ...Object.fromEntries(params) });

    if (!parsed.success || new Set(params.keys()).size !== params.size) {
      return json({ error: "Invalid analytics query" }, 400);
    }
    const query = parsed.data;
    const now = deps.now?.() ?? new Date();
    const end = query.until ?? now.toISOString();
    const age = now.getTime() - Date.parse(end);

    if (!Number.isFinite(age) || age < 0 || age > 86_400_000) {
      return json({ error: "Refresh the report to start a new snapshot." }, 400);
    }
    const startDate = new Date(end);

    startDate.setUTCHours(0, 0, 0, 0);
    startDate.setUTCDate(startDate.getUTCDate() - Number(query.days) + 1);
    const start = startDate.toISOString();

    try {
      if (query.scope === "profiles") {
        const breakdown = await deps.readProfiles({
          start,
          end,
          surface: query.surface ?? null,
          model: query.model ?? null,
          offset: query.offset,
        });

        return json({ start, end, ...breakdown });
      }
      const owner =
        query.scope === "app" ? null : query.scope === "profile" ? query.ownerId : admin.sbUserId;
      const rows = await deps.read(owner, start, end);

      return json({ start, end, rows });
    } catch {
      return json(
        { error: "Usage unavailable. Check the analytics migration or try a shorter range." },
        503
      );
    }
  };
}
