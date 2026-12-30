import "server-only";

import { auth } from "@clerk/nextjs/server";

import { readAdminProfile } from "@/lib/admin/read-admin-profile";

export type AdminContext = {
  clerkUserId: string;
  sbUserId: string;
};

/**
 * Returns admin context when the signed-in user passes the sandbox/admin gate.
 * Used by `app/admin/*` pages and `/api/admin/*` routes.
 * A session precondition lets settings reject a stale tab after an account switch.
 * Only the authenticated identity can select the profile.
 */
export async function requireAdmin(options?: {
  expectedSessionId: string | null;
}): Promise<AdminContext | null> {
  const { userId: clerkUserId, sessionId } = await auth();

  if (!clerkUserId || (options && (!sessionId || sessionId !== options.expectedSessionId))) {
    return null;
  }

  try {
    const profile = await readAdminProfile(clerkUserId);

    if (!profile?.admin) return null;

    return { clerkUserId, sbUserId: profile.id };
  } catch {
    return null;
  }
}
