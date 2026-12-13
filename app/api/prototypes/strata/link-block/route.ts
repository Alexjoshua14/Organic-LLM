import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

import { getStrataPageById } from "@/data/supabase/strata";
import { getSupabaseUserId } from "@/data/supabase/profiles";
import { GENERIC_SERVER_ERROR, logRouteError } from "@/lib/api/client-safe-error";
import { generateStrataLinkSummary } from "@/lib/llm/strata-link-block-summary";
import { createLogger } from "@/lib/logger";
import { checkStrataIngestLimit } from "@/lib/rate-limit/strata-ingest";
import { StrataLinkBlockProcessRequestSchema } from "@/lib/schemas/strata";
import { fetchUrlPreviewViaExa } from "@/lib/strata/fetch-url-exa";
import { assertSafePublicHttpsUrl } from "@/lib/strata/safe-url";
import {
  LINK_BLOCK_STATUS_COPY,
  type StrataLinkBlockResult,
  type StrataLinkBlockStatusCode,
  type StrataLinkBlockStatusEvent,
  type StrataLinkBlockStreamChunk,
} from "@/lib/strata/link-block-status";
import { requirePlanBudget } from "@/lib/api/plan-budget-gate";

export const maxDuration = 30;

const logger = createLogger("app/api/prototypes/strata/link-block/route.ts");

export async function POST(req: Request) {
  const clerkUser = await auth();

  if (!clerkUser?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sbUserIdResult = await getSupabaseUserId(clerkUser.userId);

  if (sbUserIdResult.error || sbUserIdResult.data == null) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }
  const sbUserId = sbUserIdResult.data;
  const planGate = await requirePlanBudget({ clerkUserId: clerkUser.userId, sbUserId });

  if (planGate) return planGate;

  let bodyJson: unknown;

  try {
    bodyJson = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = StrataLinkBlockProcessRequestSchema.safeParse(bodyJson);

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { pageId, blockId, url } = parsed.data;
  const safe = assertSafePublicHttpsUrl(url);

  if (!safe.ok) {
    return NextResponse.json({ error: safe.reason }, { status: 400 });
  }

  const limitResult = await checkStrataIngestLimit(sbUserId, pageId);

  if (!limitResult.success) {
    return NextResponse.json({ error: limitResult.error ?? "Too many requests" }, { status: 429 });
  }

  const pageBundle = await getStrataPageById(pageId);

  if (!pageBundle || pageBundle.page.owner_id !== sbUserId) {
    return NextResponse.json({ error: "Strata page not found" }, { status: 404 });
  }

  let canceled = false;
  const stream = new ReadableStream<Uint8Array>({
    cancel() {
      canceled = true;
    },
    start(controller) {
      const encoder = new TextEncoder();
      const writeChunk = (chunk: StrataLinkBlockStreamChunk) => {
        if (!canceled) controller.enqueue(encoder.encode(`${JSON.stringify(chunk)}\n`));
      };
      const writeStatus = (
        code: StrataLinkBlockStatusCode,
        message?: string,
        data?: Record<string, unknown>
      ) => {
        const event: StrataLinkBlockStatusEvent = {
          blockId,
          code,
          message: message ?? LINK_BLOCK_STATUS_COPY[code],
          at: new Date().toISOString(),
          data,
        };

        writeChunk({ type: "status", event });
      };

      (async () => {
        try {
          writeStatus("input_received");
          writeStatus("fetching_content");
          const fetched = await fetchUrlPreviewViaExa(safe.href);

          if (!fetched.ok) {
            throw new Error(fetched.error);
          }

          if (canceled || req.signal.aborted) return;
          writeStatus("summarizing");
          const summaryResult = await generateStrataLinkSummary({
            url: safe.href,
            titleHint: fetched.titleHint || safe.href,
            extractedText: fetched.text,
            signal: req.signal,
          });

          if (summaryResult.error || !summaryResult.data) {
            throw summaryResult.error ?? new Error("Unable to summarize URL");
          }

          writeStatus("streaming_response", "Streaming back response");
          const result: StrataLinkBlockResult = {
            blockId,
            url: safe.href,
            title: summaryResult.data.title,
            summary: summaryResult.data.summary,
            canEscalate: true,
          };

          writeChunk({ type: "result", result });
          writeStatus("completed", "Summary ready");
        } catch (error) {
          logRouteError(logger, "link_block", error);
          writeStatus("error", GENERIC_SERVER_ERROR);
          writeChunk({ type: "error", error: GENERIC_SERVER_ERROR });
        } finally {
          if (!canceled) controller.close();
        }
      })().catch((error) => {
        logRouteError(logger, "link_block", error);
        if (!canceled) controller.close();
      });
    },
  });

  return new NextResponse(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
    },
  });
}
