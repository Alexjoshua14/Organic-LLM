# Adaptive spoken length

Status: Accepted for implementation; deployment follows PR review.

## Context

The shared voice contract (`lib/system-prompt/speak-voice-shared.ts`) said "Answer in one short
sentence, then stop." That rule came in to stop padding: capability intros, "what next?" menus,
process narration and filler second turns. It also stopped every explanation. Jev Stage then
compressed a "walk me through" turn three more times. The Jev agent put the substance in a design
brief, the line under Organic was clipped to one sentence, and `stage_turn` returned only that line.
The voice changed the Stage and stopped talking.

## Decision

Length follows the ask, in both Speak and Jev Stage:

- Quick questions, confirmations and small talk get one or two short sentences, then stop.
- "Walk me through", "explain", "teach", "tell me about" and how or why questions get a spoken
  explanation: usually four to eight sentences in a sensible order, fewer when the topic is small,
  with no recap line. A sentence count is used because the model cannot time its own speech.
- Every padding ban stays. A few words acknowledging the ask before a slow tool are not process
  narration. Speaking a tool's result is part of answering, not a second turn.
- A brevity request now lasts: every answer stays at a sentence or two until the user asks for more.

Speak's GenUI line now says to speak the substance and never read JSON or URLs aloud. Its Ergon line
allows a spoken walk-through when one was asked for. Both used to say "the gist" or "one short
sentence", which would contradict the new rule. The Speak instruction pins were re-captured with
`scripts/capture-speak-instruction-fixtures.ts`. Its `--check` proved that all 80 option
combinations differ only by these edits.

Jev Stage voice:

- A voice turn (`voiceTurn`, set only by the Realtime tool) asks the Jev agent to write the
  explanation in its reply.
- The unclipped answer and the model's own design brief are persisted on the turn insight as
  `voiceSource`. That is at most about 4.4k characters per voice turn, on at most 40 kept insights,
  in owner-only lab data. Old records parse because the field is optional.
- `stage_turn` returns them as `answer` and `stageDetail`, together with this request's design
  status and the specialists' names.
- The line under Organic is still clipped once substance goes to Stage, as
  `docs/design/jev-stage.md` describes. `respond.ts`'s "spoken line stays brief" and "a Stage action
  can finish the turn" are deliberately unchanged, because they shape that line, not the voice.
- Typed turns, including the Stage Speech toggle, keep their brief wording.

The Jev voice says a few words before `stage_turn`, in the same response as the call. After the
result it always speaks, narrating from `answer` and `stageDetail`.

Persona voice keeps its own appended `DELIVERY — voice` overlay ("one to three short sentences").
It is more specific and comes last, so it governs persona calls on purpose.

Every Realtime session raises `max_output_tokens` from 400 to 2,000
(`SPEAK_REALTIME_MAX_OUTPUT_TOKENS`). Output audio is 1 token per 50 ms and transcript text also
counts, so 400 tokens cut speech off at about 15 seconds. 2,000 tokens is a ceiling of about 75–80
seconds, not a target.

The client now sends every `response.create` through one gate. While a response is active, the gate
defers the create and sends a single one when the response finishes. While the user speaks it sends
nothing, so a barge-in's cancelled response cannot flush a create over them; when they stop, the
session's own response (or, on persona calls, the persona's decision) takes the deferred one along.
Failed tool calls answer with an error result instead of leaving the voice silent.

## Tradeoffs and limits

- **Cost.** These are bounds, at $20 per million audio output tokens (mini) and $64 per million
  (full).
  - A long explanation of about 1,000 output tokens costs $0.02–$0.064.
  - The cap's worst case is $0.04–$0.13 per response, against $0.008–$0.026 before.
  - A ten-minute session with about five explanations adds roughly $0.08–$0.50.
  - Voice explanations on Jev also write a longer reply. Once that reply passes 240 characters
    without its own brief, it queues one designer run, the same path a long typed answer already
    takes.
- **History.** Longer turns fill the 8,000-token post-instructions window sooner, so truncation, and
  its cache misses, happen more often after about three explanations. The per-response input ceiling
  does not move.
- **Prompt cache.** Speak's and Jev's instruction prefixes changed once. Classic Stage's text did
  not change.
- **Metering.** The minute fallback (`lib/llm-cost.ts`, which assumes 30 seconds of speech per
  minute) under-counts long explanations, but only when usage events lag. It is unchanged.

## Validation

Unit coverage:

- the shared style and Speak's pinned output;
- the Jev addendum;
- `voiceSource` on voice turns versus typed turns;
- `stage_turn`'s result fields and fallbacks;
- the voice-turn clip with a brief;
- the deferred and failed-tool `response.create` paths in the voice hook.

The owner's manual voice script checks the feel: short for "Hey", a full spoken walk-through for
"walk me through…".

## Sources

- [OpenAI realtime prompting guide](https://developers.openai.com/api/docs/guides/realtime-models-prompting):
  per-task length limits, preambles before tool calls, and the warning that conflicting instructions
  degrade behaviour.
- [OpenAI Realtime costs](https://developers.openai.com/api/docs/guides/realtime-costs): audio
  output at 1 token per 50 ms.
