import "server-only";

import { isAgentAccount } from "@/lib/agent-account/agent-account";
import { supabaseServer } from "@/lib/supabase/server";

/**
 * Fresh, minimal profile access data. Never cache authorization decisions across requests.
 * An agent test account is never an admin, even with an `admin_access` row: the agent list
 * can only restrict (lib/agent-account/agent-account.ts).
 */
export async function readAdminProfile(clerkUserId: string): Promise<{
  id: string;
  admin: boolean;
} | null> {
  if (isAgentAccount(clerkUserId)) return null;
  const sb = await supabaseServer();
  const { data, error } = await sb
    .from("admin_access")
    .select("profile_id, profiles!inner(id)")
    .eq("profiles.clerk_user_id", clerkUserId)
    .maybeSingle();

  // Deny access until the membership migration has been applied and exposed by PostgREST.
  if (error?.code === "PGRST205" && error.message.includes("public.admin_access")) {
    return null;
  }
  if (error) throw new Error("Unable to load profile access.");
  if (!data || typeof data.profile_id !== "string" || !data.profile_id) return null;

  return { id: data.profile_id, admin: true };
}

/**
 * Whether a profile id belongs to an admin, for callers that hold no Clerk id (tool
 * compilation). Fails closed, and an agent test account is never an admin.
 */
export async function isAdminProfile(profileId: string): Promise<boolean> {
  try {
    const sb = await supabaseServer();
    const { data, error } = await sb
      .from("admin_access")
      .select("profile_id, profiles!inner(clerk_user_id)")
      .eq("profile_id", profileId)
      .maybeSingle();

    if (error || !data) return false;

    const profile = [data.profiles].flat()[0] as { clerk_user_id?: unknown } | undefined;

    return typeof profile?.clerk_user_id === "string" && !isAgentAccount(profile.clerk_user_id);
  } catch {
    return false;
  }
}

/** Authorization fails closed, including when the profile service is unavailable. */
export async function isAdminUser(clerkUserId: string): Promise<boolean> {
  try {
    return (await readAdminProfile(clerkUserId))?.admin === true;
  } catch {
    return false;
  }
}
