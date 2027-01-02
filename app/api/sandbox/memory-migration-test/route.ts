import { requireAdmin } from "@/lib/admin/require-admin";

/** Historical A/B retrieval read raw pre-cutover vectors and forwarded personal examples
 * to a synopsis model. Neither collection is authoritative for today's lifecycle. */
export async function POST() {
  const admin = await requireAdmin();

  return Response.json(
    {
      error: admin
        ? "Live comparison retired. Use the fictional Memory evaluations lab."
        : "Forbidden",
    },
    { status: admin ? 410 : 403, headers: { "Cache-Control": "private, no-store" } }
  );
}
