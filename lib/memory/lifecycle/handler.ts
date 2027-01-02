import "server-only";
import type { MemoryRecord } from "./state";

import { auth } from "@clerk/nextjs/server";
import { z } from "zod";

import { commitMemory, readMemoryFence } from "./authority";
import { lifecycle } from "./service";
import { MemoryConflict, MemoryOff } from "./state";

import { getSupabaseUserId } from "@/data/supabase/profiles";
import {
  checkMemoryDeleteLimit,
  checkMemoryListLimit,
  checkMemoryAddLimit,
} from "@/lib/rate-limit/memory";
import { readJsonWithLimit, RequestTooLargeError } from "@/lib/api/persona-owner";
import { isSameOriginRequest } from "@/lib/perf/request-guard";
import { isRedactPIIInMemoryEnabled, redactPII } from "@/lib/pii/redact";

const revision = z.number().int().nonnegative();
const target = { id: z.string().trim().min(1).max(256), revision, generation: revision };
const edit = z.discriminatedUnion("action", [
  z.strictObject({ ...target, action: z.literal("archive") }),
  z.strictObject({ ...target, action: z.literal("restore") }),
  z.strictObject({
    ...target,
    action: z.literal("correct"),
    text: z.string().trim().min(1).max(12000),
  }),
  z.strictObject({ ...target, action: z.literal("erase"), confirmErase: z.literal(true) }),
  z.strictObject({ ...target, action: z.literal("retryErase"), confirmErase: z.literal(true) }),
]);
const consent = z.strictObject({ enabled: z.boolean(), generation: revision });
const view = z.strictObject({
  view: z.enum(["active", "archived", "consent", "review"]),
  since: z.coerce.number().int().nonnegative().optional(),
});

const deps = {
  async owner() {
    const { userId } = await auth();

    if (!userId) return null;

    return (await getSupabaseUserId(userId)).data ?? null;
  },
  listLimit: checkMemoryListLimit,
  editLimit: checkMemoryDeleteLimit,
  addLimit: checkMemoryAddLimit,
  read: readMemoryFence,
  commit: commitMemory,
  ...lifecycle(),
};

function response(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function publicItem(item: MemoryRecord) {
  // Legacy metadata may contain arbitrary ingestion fields. Do not spread it into API responses.
  const safe = { ...item };

  delete safe.metadata;

  if (item.status !== "erased" && item.status !== "erasing") return safe;

  return {
    ...safe,
    propagation: {
      savedMemoryAndHistory: "removed",
      searchIndex: item.status === "erased" ? "verified-absent" : "pending",
      priorGeneratedViews: "suppressed",
      priorCacheEntries: "inaccessible",
      originalConversations: "retained",
      separatelySharedFeedback: "retained",
      legacyHistoryAndBackups: "unverified",
      alreadySentRequests: "cannot-recall",
    },
  };
}

export async function handleMemoryLifecycle(request: Request, api = deps) {
  if (!isSameOriginRequest(request)) return response({ error: "Forbidden" }, 403);
  try {
    const owner = await api.owner();

    if (!owner) return response({ error: "Sign in required." }, 401);
    if (request.method === "GET") {
      const parsed = view.safeParse(Object.fromEntries(new URL(request.url).searchParams));

      if (!parsed.success) return response({ error: "Invalid memory view." }, 400);
      if (parsed.data.view === "consent") return response(await api.read(owner));
      if (!(await api.listLimit(owner)).success)
        return response({ error: "Too many memory requests." }, 429);
      if (parsed.data.view === "review")
        return response(await api.review(owner, parsed.data.since));

      const { fence, records } = await api.snapshot(owner, {
        management: true,
        archive: parsed.data.view === "archived",
      });

      return response({ ...fence, items: records.map(({ item }) => publicItem(item)) });
    }

    if (!request.headers.get("content-type")?.startsWith("application/json"))
      return response({ error: "Expected JSON." }, 415);
    const body = await readJsonWithLimit(request, 64 * 1024);

    if (request.method === "PATCH") {
      const parsed = consent.safeParse(body);

      if (!parsed.success) return response({ error: "Invalid memory setting." }, 400);

      // Switching off must remain possible while Qdrant or a write limiter is unavailable.
      return response(
        await api.commit(owner, parsed.data, { action: "consent", enabled: parsed.data.enabled })
      );
    }
    if (request.method !== "POST") return response({ error: "Method not allowed." }, 405);
    const parsed = edit.safeParse(body);

    if (!parsed.success)
      return response({ error: "Invalid memory change or missing erase confirmation." }, 400);
    const { id, revision, action } = parsed.data;
    const limit = action === "correct" || action === "restore" ? api.addLimit : api.editLimit;

    if (!(await limit(owner)).success)
      return response({ error: "Too many memory changes. Try again later." }, 429);
    const change =
      parsed.data.action === "correct"
        ? {
            action: parsed.data.action,
            text: isRedactPIIInMemoryEnabled() ? redactPII(parsed.data.text) : parsed.data.text,
          }
        : parsed.data;
    const result = await api.change(owner, id, revision, change, parsed.data.generation);

    return response(
      { ...result, item: publicItem(result.item) },
      result.item.status === "erasing" ? 202 : 200
    );
  } catch (error) {
    if (error instanceof RequestTooLargeError)
      return response({ error: "Memory change is too large." }, 413);
    if (error instanceof SyntaxError) return response({ error: "Expected JSON." }, 400);
    if (error instanceof MemoryConflict || error instanceof MemoryOff)
      return response({ error: error.message }, 409);

    return response({ error: "Memory is unavailable. Refresh to verify the latest state." }, 503);
  }
}
