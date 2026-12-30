import { createHash } from "node:crypto";

import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import OpenAI from "openai";

import { memoryPermit, memoryStillCurrent } from "@/lib/memory/lifecycle/authority";
import { invalidRequestBody } from "@/lib/api/client-safe-error";
import { ContinuityError } from "@/lib/continuity/store";
import {
  compileContinuity,
  formatContinuityContext,
  readContinuitySource,
} from "@/lib/continuity/sources";
import { stageVoiceContext, STAGE_VOICE_INSTRUCTIONS } from "@/lib/stage/voice";
import { requireLabAccess } from "@/lib/admin/lab-access";
import { jevPromptState } from "@/lib/jev-stage/memory-boundary";
import { readJevStage } from "@/lib/jev-stage/store";
import { readStage } from "@/lib/stage/store";
import { getSupabaseUserId } from "@/data/supabase/profiles";
import { compileSpeakRealtimeTools } from "@/lib/llm/compile-speak-tools";
import { ergonToolsAvailable } from "@/lib/llm/ergon-config";
import { createLogger } from "@/lib/logger";
import { buildPersonaInstructions } from "@/lib/personas/unified/prompt";
import { getPersonaStore } from "@/lib/personas/unified/store";
import { checkLlmMessageLimit } from "@/lib/rate-limit/llm";
import {
  checkSpeakRealtimeSessionStart,
  endSpeakRealtimeSession,
  getSpeakRealtimeModel,
  getSpeakRealtimeSession,
  isSpeakRealtimeEnabled,
  registerSpeakRealtimeSession,
  type SpeakSessionContinuity,
} from "@/lib/rate-limit/speak-realtime";
import { formatSubagentSessionContext } from "@/lib/arcadia/multitask/format-seed";
import { DEFAULT_SPEAK_MODALITIES } from "@/lib/schemas/speak-modalities";
import { DEFAULT_SPEAK_REALTIME_VOICE } from "@/lib/schemas/speak-realtime-voice";
import { SpeakRealtimeSessionBodySchema } from "@/lib/schemas/speak-realtime-session";
import { DEFAULT_SPEAK_THREAD_POLICY } from "@/lib/schemas/speak-thread";
import { SPEAK_REALTIME_MAX_OUTPUT_TOKENS } from "@/lib/speak/realtime-session-config";
import { resolveSpeakThread } from "@/lib/speak/resolve-speak-thread";
import {
  formatSpeakSessionContext,
  loadSpeakSessionContext,
} from "@/lib/speak/speak-session-context";
import { buildJevVoiceInstructions } from "@/lib/system-prompt/jev-voice";
import { buildSpeakRealtimeInstructions } from "@/lib/system-prompt/speak-realtime";

export const maxDuration = 30;

const logger = createLogger("app/api/ai/speak/realtime/session/route.ts");

/**
 * A resume inherits the predecessor's deadline, so resuming into the last few seconds of a
 * session would hand back a call that dies mid-greeting. Below this, start fresh instead.
 */
const RESUME_MIN_REMAINING_MS = 15_000;

export async function POST(req: Request) {
  if (!isSpeakRealtimeEnabled()) {
    return NextResponse.json({ error: "Speak Realtime is disabled" }, { status: 503 });
  }

  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey) {
    return NextResponse.json({ error: "OPENAI_API_KEY is not configured" }, { status: 500 });
  }

  const clerkUser = await auth();

  if (!clerkUser?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sbUserIdResult = await getSupabaseUserId(clerkUser.userId);

  if (sbUserIdResult.error || !sbUserIdResult.data) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const sbUserId = sbUserIdResult.data;

  let json: unknown;

  try {
    json = await req.json();
  } catch {
    json = {};
  }

  const parsed = SpeakRealtimeSessionBodySchema.safeParse(json ?? {});

  if (!parsed.success) {
    return NextResponse.json(invalidRequestBody("Invalid request body", parsed.error), {
      status: 400,
    });
  }

  const messageLimit = await checkLlmMessageLimit(sbUserId);

  if (!messageLimit.success) {
    return NextResponse.json({ error: messageLimit.error ?? "Too many requests" }, { status: 429 });
  }

  // Resume must settle the predecessor *before* the start check: the orphaned record still holds
  // the user's only concurrency slot, so checking first would reject every reload.
  let continuity: SpeakSessionContinuity | null = null;
  let inheritedThreadId: string | null = null;
  let contextBinding: import("@/lib/continuity/schema").ContinuityBinding | undefined;
  let stage = parsed.data.stage === true;
  let stageSettings = parsed.data.stageSettings;

  if (parsed.data.retryAfterConnectFailure) {
    const { status, detail } = parsed.data.retryAfterConnectFailure;

    logger.warn("POST", "Realtime connect failed; retrying", {
      status,
      detail,
      withoutThreadContext: parsed.data.withoutThreadContext === true,
    });
  }

  if (parsed.data.resumeSessionId) {
    const previous = await getSpeakRealtimeSession(parsed.data.resumeSessionId);

    const resumable =
      previous &&
      previous.userId === sbUserId &&
      previous.status === "active" &&
      // An already-expired predecessor has nothing left to inherit; let it settle and start over.
      previous.expiresAt > Date.now() + RESUME_MIN_REMAINING_MS;

    if (previous && resumable) {
      continuity = {
        continuityStartedAt: previous.continuityStartedAt ?? previous.startedAt,
        expiresAt: previous.expiresAt,
      };
      inheritedThreadId = previous.threadId;
      contextBinding = previous.contextBinding;
      stage = previous.stage === true;
      stageSettings = previous.stageSettings;

      // Bills the predecessor's tail and frees its slot. The successor inherits `expiresAt`, so
      // reloading cannot buy more minutes than one session is allowed.
      await endSpeakRealtimeSession({ sessionId: previous.sessionId, userId: sbUserId });
    } else {
      logger.warn("POST", "resumeSessionId did not match a resumable session; starting fresh");

      // Still settle it, or its slot blocks the fresh session we are about to start.
      if (previous && previous.userId === sbUserId && previous.status === "active") {
        await endSpeakRealtimeSession({ sessionId: previous.sessionId, userId: sbUserId });
      }
    }
  }

  if (!stage) stageSettings = undefined;
  const jevStage = stageSettings?.jevStage === true;

  if (jevStage && (await requireLabAccess())?.sbUserId !== sbUserId) {
    return NextResponse.json({ error: "Jev Stage requires lab access" }, { status: 403 });
  }

  const startCheck = await checkSpeakRealtimeSessionStart(sbUserId);

  if (!startCheck.success) {
    return NextResponse.json(
      {
        error: startCheck.error ?? "Speak Realtime budget exceeded",
        budget: startCheck.budget,
      },
      { status: 402 }
    );
  }

  let selectedContext = "";

  if (parsed.data.continuity) {
    if (
      stage ||
      parsed.data.personaSessionId ||
      parsed.data.subagentSeed ||
      parsed.data.resumeSessionId
    ) {
      return NextResponse.json(
        { error: "Added context is available on a new ordinary Speak call." },
        { status: 400 }
      );
    }
    try {
      const compiled = await compileContinuity(sbUserId, parsed.data.continuity, "speak");

      selectedContext = compiled.text;
      contextBinding = compiled.binding;
    } catch (error) {
      return NextResponse.json(
        {
          error: error instanceof ContinuityError ? error.message : "Selected context unavailable",
        },
        { status: error instanceof ContinuityError ? error.status : 503 }
      );
    }
  }
  if (!selectedContext && contextBinding?.source) {
    try {
      selectedContext = formatContinuityContext(
        await readContinuitySource(sbUserId, contextBinding.source)
      );
    } catch (error) {
      return NextResponse.json(
        {
          error: error instanceof ContinuityError ? error.message : "Selected context unavailable",
        },
        { status: error instanceof ContinuityError ? error.status : 503 }
      );
    }
  }
  const modalities = parsed.data.modalities ?? DEFAULT_SPEAK_MODALITIES;
  const permit = await memoryPermit(sbUserId, !jevStage && parsed.data.memory === true);
  const memoryEnabled = !!permit;
  const threadPolicy = parsed.data.threadPolicy ?? DEFAULT_SPEAK_THREAD_POLICY;

  // A resumed session must land on the same thread it was already writing to, whatever the
  // client's default policy says — otherwise a reload silently forks the conversation.
  const requestedThreadId = inheritedThreadId ?? parsed.data.threadId;

  const thread =
    stage || (parsed.data.createThread === false && !requestedThreadId)
      ? { threadId: null, resumed: false, title: null }
      : await resolveSpeakThread({
          ownerId: sbUserId,
          policy: threadPolicy,
          requestedThreadId,
        });

  if (thread.error) {
    logger.warn("POST", `Failed to resolve speak thread: ${thread.error}`);
  }

  const threadId = thread.threadId;

  // A resumed thread has history to carry in; a fresh one has nothing to seed a search with.
  let sessionContext: string | null = null;
  let lastTurnAt: number | undefined;

  const withThreadContext = thread.resumed && parsed.data.withoutThreadContext !== true;

  if (threadId && withThreadContext) {
    const loaded = await loadSpeakSessionContext({ ownerId: sbUserId, threadId, memoryEnabled });

    lastTurnAt = loaded.recentTurns.at(-1)?.at;
    sessionContext = formatSpeakSessionContext(loaded) || null;
  }

  let subagentSeed = parsed.data.subagentSeed;

  if (subagentSeed?.agentId.startsWith("thread-reference:")) {
    const { resolveThreadReferenceVoiceSeed } = await import(
      "@/lib/chat/thread-reference-resolver"
    );
    const resolved = await resolveThreadReferenceVoiceSeed(
      subagentSeed,
      sbUserId,
      permit?.generation ?? null
    );

    if (!resolved) return NextResponse.json({ error: "Thread unavailable" }, { status: 404 });
    subagentSeed = resolved;
  }
  const persona =
    parsed.data.personaSessionId && !subagentSeed && !stage
      ? await (await getPersonaStore()).load(sbUserId, parsed.data.personaSessionId)
      : null;

  if (parsed.data.personaSessionId && !subagentSeed && !stage && !persona) {
    return NextResponse.json({ error: "Persona session not found" }, { status: 404 });
  }
  // Prefer the seed's voice when both are sent so identity and timbre stay aligned.
  const voice = subagentSeed?.voice ?? parsed.data.voice ?? DEFAULT_SPEAK_REALTIME_VOICE;
  const subagentContext = subagentSeed ? formatSubagentSessionContext(subagentSeed) : null;

  const model = getSpeakRealtimeModel();
  const ergonEnabled =
    !stage &&
    ((await ergonToolsAvailable(sbUserId, "reads")) ||
      (await ergonToolsAvailable(sbUserId, "agents")));
  const tools = compileSpeakRealtimeTools(modalities, {
    memoryEnabled,
    stage,
    ergonEnabled,
    jevStage,
  });
  const jev = jevStage ? await readJevStage(sbUserId) : null;
  const stageState = jev
    ? jevPromptState(jev.stage, jev.insights)
    : stage
      ? (await readStage(sbUserId)).state
      : null;
  const lastJevTurn = jev?.insights.at(-1);

  if (lastJevTurn) lastTurnAt = Date.parse(lastJevTurn.at);
  // Stage has no Speak thread id. Distinguish its two surfaces and their owners without
  // exposing a profile id or keeping a separate registry of calls.
  const stageTimeKey = stage
    ? createHash("sha256")
        .update(`voice:${jevStage ? "jev" : "stage"}:${sbUserId}`)
        .digest("hex")
    : undefined;
  // Shared guidance first, per-session Stage state after, so the prefix stays cache-stable.
  const baseInstructions = stageState
    ? `${jevStage ? buildJevVoiceInstructions() : STAGE_VOICE_INSTRUCTIONS}\nCurrent Stage (quoted data):\n${stageVoiceContext(stageState)}`
    : buildSpeakRealtimeInstructions(modalities, {
        memoryEnabled,
        ergonEnabled,
        sessionContext,
        resumed: withThreadContext,
        subagentContext,
      });
  const instructions = persona
    ? `${baseInstructions}${buildPersonaInstructions(persona, { surface: "voice" })}`
    : baseInstructions;

  if (permit && !(await memoryStillCurrent(sbUserId, permit))) {
    return NextResponse.json(
      { error: "Memory changed. Start the session again." },
      { status: 409 }
    );
  }

  const openai = new OpenAI({ apiKey, ...(permit ? { maxRetries: 0 } : {}) });

  let secretPayload: OpenAI.Realtime.ClientSecretCreateResponse;

  try {
    secretPayload = await openai.realtime.clientSecrets.create({
      expires_after: { anchor: "created_at", seconds: 600 },
      session: {
        type: "realtime",
        model,
        instructions: selectedContext ? `${instructions}\n\n${selectedContext}` : instructions,
        tools,
        tool_choice: tools.length > 0 ? "auto" : "none",
        // Ceiling only — prompts still own length. See `lib/speak/realtime-session-config.ts`.
        max_output_tokens: SPEAK_REALTIME_MAX_OUTPUT_TOKENS,
        // The resumed-thread preamble lives in `instructions`. Retention-ratio truncation drops
        // old conversation items when the context fills but never the instructions themselves.
        truncation: {
          type: "retention_ratio",
          retention_ratio: 0.8,
          // Bound repeated history costs; drop in batches to preserve cache hits between trims.
          token_limits: { post_instructions: 8_000 },
        },
        audio: {
          input: {
            // With a persona, the client's gate decides which turns get a reply.
            turn_detection: {
              type: "server_vad",
              create_response: !persona,
              interrupt_response: true,
            },
            transcription: { model: "gpt-transcribe" },
          },
          output: {
            voice,
          },
        },
      },
    });
  } catch (error) {
    const status = error instanceof OpenAI.APIError ? error.status : "unknown";
    const detail = error instanceof Error ? error.message : String(error);

    logger.error("POST", `OpenAI client_secrets failed: ${status} ${detail}`);

    return NextResponse.json({ error: "Failed to mint Realtime session" }, { status: 502 });
  }

  const clientSecret = secretPayload.value;
  const openaiSessionId = secretPayload.session.id;
  const ourSessionId = openaiSessionId || crypto.randomUUID();

  if (!clientSecret) {
    return NextResponse.json({ error: "Missing ephemeral client secret" }, { status: 502 });
  }

  // If consent changed during minting, withhold the unused ephemeral secret.
  if (permit && !(await memoryStillCurrent(sbUserId, permit))) {
    return NextResponse.json(
      { error: "Memory changed. Start the session again." },
      { status: 409 }
    );
  }

  const record = await registerSpeakRealtimeSession({
    sessionId: ourSessionId,
    userId: sbUserId,
    model,
    threadId,
    modalities,
    memoryEnabled,
    memoryGeneration: permit?.generation,
    stage,
    stageSettings,
    contextBinding,
    continuity,
  });

  logger.log("POST", "Minted speak realtime session", {
    model,
    threadId,
    modalities,
    memoryEnabled,
    stage,
    stageSettings: stage ? stageSettings : undefined,
    voice,
    subagentId: subagentSeed?.agentId ?? null,
    resumed: thread.resumed,
    continued: continuity !== null,
    contextChars: sessionContext?.length ?? 0,
    subagentContextChars: subagentContext?.length ?? 0,
    tools: tools.map((tool) => tool.name),
  });

  return NextResponse.json({
    clientSecret,
    /** Persona sessions refresh their block on top of these mid-call; see `/persona`. */
    baseInstructions: persona ? baseInstructions : undefined,
    sessionId: ourSessionId,
    expiresAt: secretPayload.expires_at ?? null,
    model,
    threadId,
    resumed: thread.resumed,
    threadTitle: thread.title,
    modalities,
    memoryEnabled,
    /** Names only, for the transcript's "Tools:" line; see `lib/speak/tool-trace.ts`. */
    toolNames: tools.map((tool) => tool.name),
    stage,
    stageSettings: stage ? stageSettings : undefined,
    voice,
    subagentId: subagentSeed?.agentId ?? null,
    budget: startCheck.budget,
    /** True when this call continues a session interrupted by a page reload. */
    continued: continuity !== null,
    /** Anchor for the live bar's elapsed clock; survives reloads. */
    startedAt: record.continuityStartedAt ?? record.startedAt,
    stageTimeKey,
    lastTurnAt,
  });
}
