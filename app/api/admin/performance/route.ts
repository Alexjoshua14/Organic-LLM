import { requireAdmin } from "@/lib/admin/require-admin";

/** A local HUD request checks membership without reading or returning any metrics.
 * Each dashboard request authorizes independently, including filter changes. */
export async function HEAD() {
  return new Response(null, {
    status: (await requireAdmin()) ? 204 : 403,
    headers: { "Cache-Control": "private, no-store" },
  });
}
