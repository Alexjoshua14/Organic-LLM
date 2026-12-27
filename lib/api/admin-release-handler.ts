import type { AdminContext } from "@/lib/admin/require-admin";
import type { AdminReleasePayload } from "@/lib/release-notes/preview-manifest";

export function createAdminReleaseHandler(deps: {
  requireAdmin(): Promise<AdminContext | null>;
  readRelease(): AdminReleasePayload;
}) {
  return async () => {
    const json = (body: unknown, status = 200) =>
      Response.json(body, {
        status,
        headers: { "Cache-Control": "private, no-store" },
      });

    if (!(await deps.requireAdmin())) {
      return json({ error: "Forbidden" }, 403);
    }

    return json(deps.readRelease());
  };
}
