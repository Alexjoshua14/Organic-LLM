import "server-only";
import { auth } from "@clerk/nextjs/server";
import { getSupabaseUserId } from "@/data/supabase/profiles";

export async function threadReferenceAccount() {
  const { userId } = await auth();
  if (!userId) return null;
  const profile = await getSupabaseUserId(userId);

  if (profile.error || !profile.data) return null;

  return { clerkUserId: userId, sbUserId: profile.data };
}

export async function threadReferenceActor(): Promise<string | null> {
  return (await threadReferenceAccount())?.sbUserId ?? null;
}
