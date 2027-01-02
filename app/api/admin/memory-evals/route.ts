import { listEvaluations, startEvaluation } from "@/lib/admin/memory-evals/http";

export const maxDuration = 180;
export const GET = listEvaluations;
export const POST = startEvaluation;
