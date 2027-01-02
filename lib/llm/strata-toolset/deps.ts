import { revalidateTag } from "next/cache";
import { auth } from "@clerk/nextjs/server";

import { getSupabaseUserId } from "@/data/supabase/profiles";
import { createLogger } from "@/lib/logger";
import {
  createStrataPage,
  getStrataPageById,
  listStrataPages,
  listStrataSourcePages,
  saveStrataDocument,
} from "@/data/supabase/strata";
import { checkStrataIngestLimit } from "@/lib/rate-limit/strata-ingest";
import { redis } from "@/lib/redis/redis";

const logger = createLogger("lib/llm/strata-toolset/deps.ts");

/** The creation RPC allocates its own ID. Keep only an opaque operation key and the resulting ID. */
export type Creation = { fingerprint: string; pageId?: string };

export const strataDeps = {
  // The creation RPC uses the current Clerk session, unlike reads/saves which also carry a
  // page ID. A background turn with no matching session must not even reserve a creation.
  async canCreate(ownerId: string) {
    const { userId } = await auth();

    if (!userId) return false;
    const profile = await getSupabaseUserId(userId);

    return !profile.error && profile.data === ownerId;
  },
  get: getStrataPageById,
  list: (ownerId: string) => listStrataPages({ ownerId, wholeLibrary: true }),
  scan: listStrataSourcePages,
  create: createStrataPage,
  save: saveStrataDocument,
  limit: checkStrataIngestLimit,
  invalidate(ownerId: string, pageId: string) {
    try {
      revalidateTag(`strata-pages:${ownerId}`, "max");
      revalidateTag(`strata-page:${pageId}`, "max");
    } catch {
      // A failed cache refresh must not interrupt a seed or turn a saved page into a retry.
      logger.warn("invalidate", "Could not refresh the Strata page tags");
    }
  },
  // A timeout may mean the RPC committed. Never expire an unresolved reservation and blindly
  // create a second page. Retries can resume initial blocks once the page ID has been recorded.
  async reserve(key: string, fingerprint: string) {
    return (await redis.set(key, { fingerprint }, { nx: true })) === "OK";
  },
  lookup: (key: string) => redis.get<Creation>(key),
  async created(key: string, fingerprint: string, pageId: string) {
    await redis.set(key, { fingerprint, pageId });
  },
  async permission(ownerId: string, pageId: string) {
    return (await redis.get(`strata:allow:${ownerId}:${pageId}`)) === "allowed";
  },
  async setPermission(ownerId: string, pageId: string, allowed: boolean) {
    const key = `strata:allow:${ownerId}:${pageId}`;

    if (allowed) await redis.set(key, "allowed");
    else await redis.del(key);
  },
};

export type StrataDeps = typeof strataDeps;
