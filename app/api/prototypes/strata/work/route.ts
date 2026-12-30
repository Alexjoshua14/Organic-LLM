import { requireLabAccess } from "@/lib/admin/lab-access";
import { ownsStrataPage } from "@/data/supabase/strata";
import { clientErrorResponse } from "@/lib/api/client-safe-error";
import { readJsonWithLimit, RequestTooLargeError } from "@/lib/api/persona-owner";
import { requirePlanBudget } from "@/lib/api/plan-budget-gate";
import { strataCallOptions } from "@/lib/llm/strata-call";
import {
  isStrataPreviewReadOnly,
  STRATA_PREVIEW_READ_ONLY_MESSAGE,
} from "@/lib/strata/preview-read-only";
import { workModel, WorkRequestSchema } from "@/lib/strata/work/assistance";
import { gatewayRunner } from "@/lib/strata/work/gateway";
import { runWorkAssistance } from "@/lib/strata/work/run-assistance";

export const maxDuration = 60;
const WORK_TIMEOUT_MS = 55000;
const REQUEST_BYTES = 192 * 1024;
const route = "/api/prototypes/strata/work";

/** A preview has no tools or mutation authority. Check ownership by ID only:
 * never read the page, its thread or anyone's memory to answer this request. */
export async function POST(req: Request) {
  if (isStrataPreviewReadOnly()) return clientErrorResponse(403, STRATA_PREVIEW_READ_ONLY_MESSAGE);
  const access = await requireLabAccess();

  if (!access) return clientErrorResponse(403, "Strata lab access required.");
  const { sbUserId: ownerId, clerkUserId } = access;
  let input: unknown;

  try {
    input = await readJsonWithLimit(req, REQUEST_BYTES);
  } catch (error) {
    return clientErrorResponse(
      error instanceof RequestTooLargeError ? 413 : 400,
      "Check the selected material."
    );
  }
  const parsed = WorkRequestSchema.safeParse(input);

  if (!parsed.success) return clientErrorResponse(400, "Check the selected material.");
  if (!workModel(parsed.data.modelId))
    return clientErrorResponse(400, "Choose a model with a zero-retention route.");

  const cancel = new AbortController();
  const signal = AbortSignal.any([cancel.signal, req.signal, AbortSignal.timeout(WORK_TIMEOUT_MS)]);
  let ledgerUnavailable = false;

  async function checkBudget() {
    signal.throwIfAborted();
    if (ledgerUnavailable)
      throw clientErrorResponse(503, "Usage tracking unavailable. Further calls are paused.");
    const gate = await requirePlanBudget({ clerkUserId, sbUserId: ownerId });

    if (gate) throw gate;
  }
  try {
    if (!(await ownsStrataPage(parsed.data.pageId, ownerId)))
      return clientErrorResponse(404, "Page not found.");
    await checkBudget();
    const run = gatewayRunner((job) => {
      const options = strataCallOptions({
        ownerId,
        model: job.model,
        operation: `strata.work.${job.role}`,
        route,
        signal,
      });

      return {
        ...options,
        async onStepEnd(step) {
          try {
            await options.onStepEnd(step);
          } catch {
            // The SDK may swallow hook errors. Fail closed before any later step.
            ledgerUnavailable = true;
          }
        },
      };
    });
    const result = await runWorkAssistance(parsed.data, run, signal, checkBudget);

    if (ledgerUnavailable)
      result.warnings.push("Usage tracking was interrupted. Check usage before retrying.");

    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof Response) return error;
    if (signal.aborted)
      return clientErrorResponse(req.signal.aborted ? 499 : 504, "The preview stopped.");

    // A provider error can include the person's prompt, excerpts and raw output.
    return clientErrorResponse(502, "Couldn’t finish a preview. Your work is unchanged.");
  } finally {
    // Stop any independent request still running if a sibling failed.
    cancel.abort();
  }
}
