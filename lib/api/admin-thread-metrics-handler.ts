import type { AdminContext } from "@/lib/admin/require-admin";
import type { ThreadMetricsRow } from "@/lib/thread-metrics/export";

import { z } from "zod";

import { buildThreadMetrics } from "@/lib/thread-metrics/export";

/** Downloads one of the admin's own threads as metrics JSON. Other people's threads read as missing. */
export function createThreadMetricsHandler(deps: {
  requireAdmin(): Promise<AdminContext | null>;
  read(threadId: string, ownerId: string): Promise<ThreadMetricsRow[] | null>;
  now?: () => Date;
}) {
  return async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
    const headers = { "Cache-Control": "no-store" };
    const fail = (error: string, status: number) => Response.json({ error }, { status, headers });
    const admin = await deps.requireAdmin();

    if (!admin) return fail("Forbidden", 403);
    const { id } = await params;

    if (!z.guid().safeParse(id).success) return fail("Thread not found", 404);

    try {
      const rows = await deps.read(id, admin.sbUserId);

      if (!rows) return fail("Thread not found", 404);
      const exportedAt = (deps.now?.() ?? new Date()).toISOString();
      const filename = `thread-metrics-${id.slice(0, 8)}-${exportedAt.slice(0, 10)}.json`;

      return new Response(
        JSON.stringify(buildThreadMetrics({ threadId: id, exportedAt, rows }), null, 2),
        {
          headers: {
            ...headers,
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="${filename}"`,
          },
        }
      );
    } catch {
      return fail("Couldn’t export this thread’s metrics", 500);
    }
  };
}
