import { requireAdmin } from "@/lib/admin/require-admin";
import { createAdminReleaseHandler } from "@/lib/api/admin-release-handler";
import { buildAdminReleasePayload } from "@/lib/release-notes/preview-manifest";
import { resolveCurrentAppVersion } from "@/lib/release-notes/versions";

export const dynamic = "force-dynamic";

export const GET = createAdminReleaseHandler({
  requireAdmin,
  readRelease: () => buildAdminReleasePayload(resolveCurrentAppVersion()),
});
