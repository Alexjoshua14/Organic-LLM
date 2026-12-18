import "server-only";

import type { StrataPage } from "@/lib/schemas/strata";

import { auth } from "@clerk/nextjs/server";
import { cache } from "react";
import { z } from "zod";

import { getSupabaseUserId } from "@/data/supabase/profiles";
import { getStrataPageByIdCached, listStrataPagesCached } from "@/data/supabase/strata";
import { createLogger } from "@/lib/logger";
import { buildStrataPageDefaults, STRATA_DEFAULT_UNTITLED_TITLE } from "@/lib/schemas/strata";

const logger = createLogger("strata workspace");

type Owner = { ownerId: string } | { error: string };
type Library = { ownerId: string; dbAvailable: boolean; pages: StrataPage[] } | { error: string };

const loadOwner = cache(async (): Promise<Owner> => {
  const { userId } = await auth();

  if (!userId) return { error: "You need to sign in to use Strata." };

  const { data: ownerId, error } = await getSupabaseUserId(userId);

  if (error || !ownerId) return { error: "Could not resolve your profile for Strata." };

  return { ownerId };
});

export async function loadStrataLibrary(): Promise<Library> {
  const owner = await loadOwner();

  if ("error" in owner) return owner;

  try {
    const pages = await listStrataPagesCached(owner.ownerId);

    return { ...owner, dbAvailable: true, pages };
  } catch (error) {
    if (process.env.NODE_ENV === "development") {
      logger.error("loadStrataLibrary", "Failed to list pages from Supabase", error);
    }

    return { ...owner, dbAvailable: false, pages: [] };
  }
}

export const loadStrataDocument = cache(async (id: string) => {
  if (!id.startsWith("local-") && !z.uuid().safeParse(id).success) return null;

  const owner = await loadOwner();

  if ("error" in owner) return null;

  const fallback = () => ({
    initialData: buildStrataPageDefaults(id, STRATA_DEFAULT_UNTITLED_TITLE, owner.ownerId),
    dbAvailable: false,
  });

  if (id.startsWith("local-")) return fallback();

  try {
    const initialData = await getStrataPageByIdCached(id);

    return initialData?.page.owner_id === owner.ownerId ? { initialData, dbAvailable: true } : null;
  } catch (error) {
    if (process.env.NODE_ENV === "development") {
      logger.error("loadStrataDocument", "Failed to load page from Supabase", error);
    }

    return fallback();
  }
});
