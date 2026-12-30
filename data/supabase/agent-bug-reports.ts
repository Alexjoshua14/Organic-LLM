import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";

import { isAgentAccount } from "@/lib/agent-account/agent-account";
import { supabaseAdmin } from "@/lib/supabase/supabase-admin";

const db: SupabaseClient<Database> = supabaseAdmin;
const TABLE = "agent_bug_report_consent";
const ACCESS_TIMEOUT_MS = 2_000;

/**
 * A queue or worker has a trusted profile id, but not necessarily a Clerk request.
 * Check consent, current admin membership and the agent-account exclusion in one
 * uncached read. Neither a lab grant nor the editable profile can confer access.
 */
export async function canReportOrganicBug(profileId: string): Promise<boolean> {
  if (!profileId) return false;

  try {
    const { data, error } = await db
      .from("profiles")
      .select(
        "clerk_user_id,admin_access!inner(profile_id),agent_bug_report_consent!inner(enabled)"
      )
      .eq("id", profileId)
      .eq("agent_bug_report_consent.enabled", true)
      .abortSignal(AbortSignal.timeout(ACCESS_TIMEOUT_MS))
      .maybeSingle();

    return (
      !error &&
      typeof data?.clerk_user_id === "string" &&
      Boolean(data.clerk_user_id) &&
      !isAgentAccount(data.clerk_user_id) &&
      data.admin_access?.profile_id === profileId &&
      data.agent_bug_report_consent?.enabled === true
    );
  } catch {
    return false;
  }
}

/** The settings route resolves the signed-in admin. A missing row is off, a failed read is unknown. */
export async function readBugReportConsent(profileId: string): Promise<boolean | null> {
  const { data, error } = await db
    .from(TABLE)
    .select("enabled")
    .eq("profile_id", profileId)
    .maybeSingle();

  return error ? null : data?.enabled === true;
}

export async function writeBugReportConsent(profileId: string, enabled: boolean): Promise<boolean> {
  const { data, error } = await db
    .from(TABLE)
    .upsert(
      { profile_id: profileId, enabled, updated_at: new Date().toISOString() },
      { onConflict: "profile_id" }
    )
    .select("enabled")
    .single();

  return !error && data?.enabled === enabled;
}
