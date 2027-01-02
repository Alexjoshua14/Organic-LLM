import type { MemoryEvalCase, MemoryEvalMode, MemoryEvalRun } from "@/lib/evals/memory/types";

export const EVAL_PAGE_SIZE = 20;
export const EVAL_QUESTION_LENGTH = 1000;
export const EVAL_HISTORY_LENGTH = 3;
export const EVAL_ROUTE = "/api/admin/memory-evals";

export type EvalEntry = {
  id: string;
  mode: MemoryEvalMode;
  status: MemoryEvalRun["status"] | "running" | "failed";
  createdAt: string;
};
export type EvalPage = { entries: EvalEntry[]; hasMore: boolean };
export type EvalCaseSummary = Pick<MemoryEvalCase, "historyId" | "arm" | "title" | "split"> & {
  index: number;
  failureCount: number;
  unavailable: boolean;
};
export type EvalDetail = Omit<MemoryEvalRun, "cases"> & {
  cases: EvalCaseSummary[];
  interruptions: { reason: string; count: number }[];
};
export type EvalQuestion = { question: string; previousQuestions: string[]; index?: number };

export function summarizeRun(run: MemoryEvalRun): EvalDetail {
  const reasons = new Map<string, number>();

  for (const item of run.cases)
    for (const group of item.groups)
      if (group.route === "unavailable")
        reasons.set(group.reason, (reasons.get(group.reason) ?? 0) + 1);

  return {
    interruptions: Array.from(reasons, ([reason, count]) => ({ reason, count })),
    ...run,
    cases: run.cases.map(({ historyId, arm, title, split, failures, groups }, index) => ({
      historyId,
      arm,
      title,
      split,
      index,
      failureCount: failures.length,
      unavailable: groups.some((group) => group.route === "unavailable"),
    })),
  };
}
