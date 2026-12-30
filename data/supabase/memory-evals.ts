import "server-only";

import type { MemoryEvalMode, MemoryEvalRun } from "@/lib/evals/memory/types";
import type { EvalEntry, EvalPage } from "@/lib/admin/memory-evals/contracts";

import { isDeepStrictEqual } from "node:util";

import { z } from "zod";

import { requireAdmin } from "@/lib/admin/require-admin";
import { EVAL_PAGE_SIZE } from "@/lib/admin/memory-evals/contracts";
import { MemoryEvalRunSchema } from "@/lib/evals/memory/types";
import { summarizeArm } from "@/lib/evals/memory/score";

const TABLE = "memory_eval_runs";
const LIST_FIELDS = "id, mode, status, created_at";
const LEASE_MS = 5 * 60_000; // Longer than the route limit. Never resume an expired worker.
const Entry = z.object({
  id: z.uuid(),
  mode: z.enum(["offline", "gateway"]),
  status: z.enum(["running", "completed", "cancelled", "partial", "failed"]),
  created_at: z.iso.datetime({ offset: true }),
});

function entry(row: unknown): EvalEntry {
  const { id, mode, status, created_at: createdAt } = Entry.parse(row);

  return {
    id,
    mode,
    createdAt,
    status:
      status === "running" && Date.parse(createdAt) < Date.now() - LEASE_MS ? "failed" : status,
  };
}

function validatedArtifact(value: unknown, id: string, mode: MemoryEvalMode) {
  const run = MemoryEvalRunSchema.parse(value);

  if (run.id !== id || run.mode !== mode) throw new Error("Invalid evaluation artifact");
  // Validate v1 against its own evidence. A newer fixture hash or policy must not hide old runs.
  for (const summary of run.summaries) {
    if (!isDeepStrictEqual(summary, summarizeArm(summary.arm, run.cases)))
      throw new Error("Invalid evaluation totals");
  }
  if (
    run.status === "completed" &&
    run.cases.some((item) => item.groups.some((group) => group.route === "unavailable"))
  )
    throw new Error("Incomplete evaluation");

  return run;
}

/** The only service-role boundary for this private table. Never export the client to the browser. */
export async function openMemoryEvalStore() {
  const actor = await requireAdmin();

  if (!actor) return null;
  const { supabaseAdmin } = await import("@/lib/supabase/supabase-admin");
  const runs = () => supabaseAdmin.from(TABLE);

  return {
    actor,
    async list(offset: number): Promise<EvalPage> {
      const { data } = await runs()
        .select(LIST_FIELDS)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(offset, offset + EVAL_PAGE_SIZE)
        .throwOnError();

      return {
        entries: data.slice(0, EVAL_PAGE_SIZE).map(entry),
        hasMore: data.length > EVAL_PAGE_SIZE,
      };
    },
    async read(id: string) {
      const { data } = await runs()
        .select("id, mode, status, created_at, artifact")
        .eq("id", id)
        .maybeSingle()
        .throwOnError();

      if (!data) return null;
      const record = entry(data);

      if (record.id !== id) throw new Error("Mismatched evaluation record");
      if (record.status === "running" || record.status === "failed") return { record, run: null };
      const run = validatedArtifact(data.artifact, id, record.mode);

      if (run.status !== record.status) throw new Error("Mismatched evaluation status");

      return { record, run };
    },
    async reserve(mode: MemoryEvalMode, requestId: string) {
      const now = new Date();

      await runs()
        .update({ status: "failed", finished_at: now.toISOString() })
        .eq("mode", mode)
        .eq("status", "running")
        .lt("created_at", new Date(now.valueOf() - LEASE_MS).toISOString())
        .throwOnError();
      const { data, error } = await runs()
        .insert({ mode, request_id: requestId })
        .select(LIST_FIELDS)
        .single();

      if (!error) return { claimed: true as const, record: entry(data) };
      if (error.code !== "23505") throw error;
      // Same key retries return the original immutable record. Different requests must wait.
      const existing = await runs()
        .select(LIST_FIELDS)
        .eq("request_id", requestId)
        .eq("mode", mode)
        .maybeSingle()
        .throwOnError();

      return { claimed: false as const, record: existing.data ? entry(existing.data) : null };
    },
    async finish(id: string, mode: MemoryEvalMode, result: MemoryEvalRun | null) {
      const artifact = result ? validatedArtifact(result, id, mode) : null;
      const { data } = await runs()
        .update({
          status: artifact?.status ?? "failed",
          finished_at: new Date().toISOString(),
          artifact,
        })
        .eq("id", id)
        .eq("mode", mode)
        .eq("status", "running")
        .gte("created_at", new Date(Date.now() - LEASE_MS).toISOString())
        .select(LIST_FIELDS)
        .single()
        .throwOnError();

      return entry(data);
    },
  };
}

export type MemoryEvalStore = NonNullable<Awaited<ReturnType<typeof openMemoryEvalStore>>>;
