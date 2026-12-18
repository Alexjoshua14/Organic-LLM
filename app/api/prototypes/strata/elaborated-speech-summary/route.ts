import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import z from "zod";

import { generateStrataElaboratedSpeechSummaryScript } from "@/lib/llm/strata-elaborated-speech-summary";
import { createLogger } from "@/lib/logger";
import { markdownToTtsPlainText } from "@/lib/strata/elaborated-tts";
import { requirePlanBudget } from "@/lib/api/plan-budget-gate";
import { getSupabaseUserId } from "@/data/supabase/profiles";
import { STRATA_TEXT_SOURCE_BODY_MAX } from "@/lib/schemas/strata";

export const maxDuration = 60;

const logger = createLogger("app/api/prototypes/strata/elaborated-speech-summary/route.ts");

const BodySchema = z.object({
  elaboratedMarkdown: z.string().max(STRATA_TEXT_SOURCE_BODY_MAX),
  pageId: z.string().min(1).max(128).optional(),
  /** When `eleven_v3`, the script may include ElevenLabs v3 square-bracket audio tags for pacing. */
  ttsModel: z.string().min(1).max(128).optional(),
});

export async function POST(req: Request) {
  const user = await auth();

  if (!user?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sbUserIdResult = await getSupabaseUserId(user.userId);

  if (sbUserIdResult.error || !sbUserIdResult.data) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const planGate = await requirePlanBudget({
    clerkUserId: user.userId,
    sbUserId: sbUserIdResult.data,
  });

  if (planGate) return planGate;

  let body: unknown;

  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const parsed = BodySchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const elaboratedPlain = markdownToTtsPlainText(parsed.data.elaboratedMarkdown);

  if (!elaboratedPlain) {
    return NextResponse.json({ error: "Elaborated section is empty" }, { status: 400 });
  }

  const result = await generateStrataElaboratedSpeechSummaryScript({
    ownerId: sbUserIdResult.data,
    signal: req.signal,
    elaboratedPlain,
    contextId: parsed.data.pageId,
    ttsModelId: parsed.data.ttsModel,
  });

  if (result.error || result.data == null) {
    logger.error("POST", result.error?.name ?? "Speech script failed");

    return NextResponse.json(
      { error: "Couldn’t prepare the audio summary. Try again." },
      { status: 502 }
    );
  }

  return NextResponse.json({ script: result.data });
}
