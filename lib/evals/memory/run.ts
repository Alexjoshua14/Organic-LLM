import type { AdminContext } from "@/lib/admin/require-admin";
import type { MemoryEvalMode, MemoryEvalRun } from "./types";

import { z } from "zod";

import { offlineReviewers } from "./reviewers";
import { evaluateFictionalSuite } from "./suite";

/** No uploads, live-memory option, ad hoc prompts, provider override or fallback. */
export async function runMemoryEvaluation(
  options: {
    id?: string;
    mode?: MemoryEvalMode;
    actor?: AdminContext;
    signal?: AbortSignal;
  } = {}
): Promise<MemoryEvalRun> {
  if (Object.keys(options).some((key) => !["mode", "id", "actor", "signal"].includes(key))) {
    throw new Error("Only built-in fictional histories can be evaluated");
  }
  const { mode = "offline", signal, actor } = options;
  const id = z.uuid().parse(options.id ?? crypto.randomUUID());

  if (mode === "offline") return evaluateFictionalSuite({ id, mode, signal }, offlineReviewers);
  if (mode !== "gateway" || !actor)
    throw new Error("An administrator is required for model evaluation");

  const { runGatewayEvaluation } = await import("./gateway");

  return runGatewayEvaluation({ id, signal, actor });
}
