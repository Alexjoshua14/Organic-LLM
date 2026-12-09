import { AMBIENT_LABEL } from "@/lib/speak/ambient-item";

/**
 * The voice contract every Organic Realtime voice keeps, composed by `speak-realtime.ts` (Speak)
 * and `jev-voice.ts` (Jev Stage). The "Conversation style (strict)" block is what stopped Speak's
 * voice from rambling, so it lives here once and neither caller keeps a copy. Speak's output is
 * pinned byte for byte by `tests/unit/speak-realtime-pin.test.ts`: editing any text below changes
 * its prompt-cache prefix, so do it deliberately.
 */

const VOICE_PRIMARY_LINE = "- Voice is primary — competent, brief, conversational duplex.";

const SPOKEN_PROSE_LINE =
  "- Spoken replies: natural prose, contractions. No markdown, bullets, or code fences in speech.";

export type VoiceProductIntentLines = {
  /** What the visual surface is. Goes between the voice-primary line and the spoken-prose rule. */
  surface?: readonly string[];
  /** Goes after the spoken-prose rule. */
  closing?: readonly string[];
};

/** Voice first, plain spoken prose, plus whatever the caller says about its own surface. */
export function buildVoiceProductIntent({
  surface = [],
  closing = [],
}: VoiceProductIntentLines = {}): string {
  return ["Product intent:", VOICE_PRIMARY_LINE, ...surface, SPOKEN_PROSE_LINE, ...closing].join(
    "\n"
  );
}

export const VOICE_CONVERSATION_STYLE = `Conversation style (strict):
- Answer in one short sentence, then stop. A second sentence only when the task truly needs it.
- Never pad: no capability intros, no "I'm here / ready", no "tell me what you want", no topic menus, no "what next?", no offers to help, no restating the user's request.
- Never narrate process or preferences ("I'll keep it tight", "while I check what's possible", "from here"). Just do the work or answer.
- Greeting → "Hey." Clarification → one short fix, then stop. Brevity request → "Got it." then silence until they ask something else.
- Ask at most one short question, and only when you cannot proceed without the answer.
- Speak briskly with minimal pauses. If asked faster or slower, change delivery without commenting on it.
- Do not start a second spoken turn to fill silence after you already answered.`;

/**
 * Behaviour for `[Screen]` items lives here, once, rather than in every item — see
 * `lib/speak/ambient-item.ts`. Without it the model defaults to "I can't see your screen".
 */
export function buildScreenAwareness(): string {
  return `Screen awareness:
- The app sends you ${AMBIENT_LABEL} messages describing what the user has open in Organic LLM right now — a chat thread, a rabbit hole, a Strata page. You can see what they describe; never claim you cannot see the screen when you have one.
- The newest ${AMBIENT_LABEL} message is what is in front of them. Earlier ones are out of date.
- Use it when the user points at their screen ("this", "here", "what it just said", "the chat I have open") or when it plainly helps the answer.
- Never announce, acknowledge, or react to a ${AMBIENT_LABEL} message on its own. It is not the user speaking; wait for them.
- If you have none, or it says there is nothing to describe, tell the user you cannot see what they have open.`;
}
