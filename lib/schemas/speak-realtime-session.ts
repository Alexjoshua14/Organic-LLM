import { z } from "zod";

import { ContinuitySelectionSchema } from "@/lib/continuity/schema";
import { SpeakModalitiesSchema } from "@/lib/schemas/speak-modalities";
import { SpeakRealtimeVoiceSchema } from "@/lib/schemas/speak-realtime-voice";
import { SpeakSubagentSeedSchema } from "@/lib/schemas/speak-subagent-context";
import { SpeakThreadPolicySchema } from "@/lib/schemas/speak-thread";
import { StageTurnSettingsSchema } from "@/lib/stage/schema";

/**
 * Body of `POST /api/ai/speak/realtime/session`. Lives outside the route so tests can check that
 * what clients send parses, since a route file may only export its handlers and config.
 */
export const SpeakRealtimeSessionBodySchema = z.object({
  continuity: ContinuitySelectionSchema.optional(),
  stage: z.boolean().optional(),
  stageSettings: StageTurnSettingsSchema.optional(),
  threadId: z.string().uuid().optional().nullable(),
  modalities: SpeakModalitiesSchema.optional(),
  /** `false` starts a thread-less session (no persistence). Older clients only send this. */
  createThread: z.boolean().optional().default(true),
  threadPolicy: SpeakThreadPolicySchema.optional(),
  /** Mirrors chat's composer memory toggle: enables `search_memories` and transcript ingest. */
  memory: z.boolean().optional(),
  /**
   * Session the client was in before a page reload, from `/api/ai/speak/realtime/active`.
   * Settles the orphaned record and inherits its thread and clock rather than starting over.
   */
  resumeSessionId: z.string().min(1).max(200).optional(),
  /**
   * Retry after `resumeSessionId` minted but never connected. Carries why, since the SDP exchange
   * happens in the browser and the server would otherwise only see the session close.
   */
  retryAfterConnectFailure: z
    .object({
      status: z.number().int(),
      detail: z.string().max(500),
    })
    .optional(),
  /** Keeps the thread but omits its summary, memories and recent turns from the instructions. */
  withoutThreadContext: z.boolean().optional(),
  /**
   * OpenAI Realtime output voice. Defaults to alloy for ordinary Speak Live.
   * Arcadia multitask Speak-to passes a per-subagent voice so agents sound distinct.
   */
  voice: SpeakRealtimeVoiceSchema.optional(),
  /** Seeds instructions with a subagent's identity, goal, and current progress. */
  subagentSeed: SpeakSubagentSeedSchema.optional(),
  /** A unified persona session to speak as; ignored for subagent sessions. */
  personaSessionId: z.uuid().optional(),
});

export type SpeakRealtimeSessionBody = z.infer<typeof SpeakRealtimeSessionBodySchema>;
