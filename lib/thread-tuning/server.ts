import "server-only";

import type { IntentTokenData, PersonaTokenData } from "./token";

import { scanThreadTuningText } from "./scan";
import { verifyThreadTuningToken } from "./token";
import { PERSONA_TEXT_MAX_CHARS } from "./types";

import { chatModelById } from "@/lib/schemas/chat";

export type ResolvedThreadTuning = {
  intent: IntentTokenData | null;
  persona: PersonaTokenData | null;
};

export const NO_THREAD_TUNING: ResolvedThreadTuning = { intent: null, persona: null };

/**
 * Verifies the tuning tokens a chat request carries. Only tokens this server signed, for this
 * owner and this thread, count; their text is scanned again before it reaches a system prompt.
 * Anything that fails is dropped silently: the turn runs untuned.
 */
export function resolveThreadTuning(params: {
  tokens: { intentToken?: string; personaToken?: string } | undefined;
  threadId: string;
  ownerId: string;
}): ResolvedThreadTuning {
  if (!params.tokens) return NO_THREAD_TUNING;
  const { threadId, ownerId } = params;
  const intent = verifyThreadTuningToken({
    token: params.tokens.intentToken,
    kind: "intent",
    threadId,
    ownerId,
  });
  const persona = verifyThreadTuningToken({
    token: params.tokens.personaToken,
    kind: "persona",
    threadId,
    ownerId,
  });
  const intentClean =
    intent &&
    scanThreadTuningText(`${intent.label}\n${intent.summary}`, 400).verdict === "clean" &&
    isPinnableModel(intent.modelId);
  const personaClean =
    persona &&
    persona.text
      .split("\n")
      .every((line) => scanThreadTuningText(line, PERSONA_TEXT_MAX_CHARS).verdict === "clean");

  return { intent: intentClean ? intent : null, persona: personaClean ? persona : null };
}

/** Auto only ever pins catalog models that support ZDR and are open to every member. */
export function isPinnableModel(modelId: string): boolean {
  const row = chatModelById(modelId);

  return Boolean(row && !row.adminOnly && row.supportsZeroDataRetention !== false);
}
