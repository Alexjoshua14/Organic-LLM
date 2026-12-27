import { requireAdmin } from "@/lib/admin/require-admin";
import { createAdminReleaseHandler } from "@/lib/api/admin-release-handler";
import { buildAdminReleasePayload } from "@/lib/release-notes/identity";
import { APP_VERSION } from "@/lib/app-version";

export const dynamic = "force-dynamic";

export const GET = createAdminReleaseHandler({
  requireAdmin,
  readRelease: () => buildAdminReleasePayload(APP_VERSION),
});
