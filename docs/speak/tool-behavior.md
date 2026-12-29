# Speak — tool behavior

How Speak behaves when it uses a tool: what it says, and what it shows.

**Status:** Locked principles, starter per-tool defaults. Locked 2026-08-08. The four principles
are settled; the per-tool table is a starting point to refine with the user, tool by tool. Do not
relitigate the principles without an explicit decision — see the
[maintenance protocol](../hub/maintenance-protocol.md).

## Principles (locked)

1. **Speech carries the relationship; visuals carry the evidence.** The conversation is the
   product. A card supports what was said; it never replaces it.
2. **Acknowledge before latency; stay silent when instant.** If a tool returns in under ~1s,
   say nothing — narrating a fast lookup is noise. If it will take longer, acknowledge *before*
   the wait, not after.
3. **One visual anchor per tool turn.** Multiple cards for one turn splits attention and reads
   as a dashboard, not a conversation.
4. **Long-running tools: brief ack → working state → result card.** Never a silent gap; never a
   monologue while waiting.

The silent-under-1s rule is the one most easily lost in implementation. A spoken "let me check"
on a 300ms memory hit makes the agent feel slower than it is.

## Conversational defaults

Realtime's conversation style lives once in
[`speak-voice-shared.ts`](../../lib/system-prompt/speak-voice-shared.ts) and is composed by
[`speak-realtime.ts`](../../lib/system-prompt/speak-realtime.ts) (Speak) and
[`jev-voice.ts`](../../lib/system-prompt/jev-voice.ts) (Jev Stage). Length follows the ask: a
quick exchange gets one or two short sentences and stops; "walk me through", "explain" and "tell
me about" get a spoken explanation, usually four to eight sentences. No padding, process
narration, or fill-silence follow-ups; a few words before a slow tool are an acknowledgment, not
narration. Greetings stay minimal, and a brevity request keeps every later answer short. Pacing
changes are silent. See [Adaptive spoken length](./decisions/20261209-adaptive-spoken-length.md).

Connected Ergon requests use `read_ergon`: projects/tickets need Organic `read` (or `write`);
docs (`list_documents`, `get_document`, `get_clause`) need `agents`. Vague "check Ergon" calls
`list_projects`; doc asks list then `get_document` for full text — never web preview. The tool
rechecks the session owner's OAuth connection on each call. Missing access points once to
Settings → Connectors.

## Per-tool defaults (starter)

Refine per tool with the user. These are defaults, not contracts.

| Tool / capability | Spoken acknowledgment | Visual treatment |
|-------------------|----------------------|------------------|
| Memory search | Silent if fast. If slow: "Let me check what I remember about that" | Usually none; optional brief caption |
| Web search | "I'll look that up" / "Give me a second" | Citation strip or compact source card; full web preview only if the user asks to see the page |
| Restaurant gather | "Let me find some options" | `RestaurantCard` in the side panel — `components/chat/gen-ui/blocks/restaurant-card/` |
| Task capture (Ergon) | "Got it — I'll add that" | Small confirmation card |
| Gen UI (plans, lists, cards) | Speak the substance at the length the ask calls for | Full card in the panel. **Do not describe the UI** |
| Text to copy (prompt, command, code) | One short line, e.g. "It's on screen." Never read it aloud | `show_copyable_text`: the shared `CodeBlock` with its copy button, in the panel |
| Thread / history recall | "Pulling up what we talked about last time" | Optional condensed caption on resume |
| Mermaid / diagrams | "I'll sketch that out" | Diagram in the panel |
| Errors / timeouts | "That didn't work." (no offer; the user asks to retry) | Subtle error state on the orb or panel |

## Copyable text and the gen-UI catalog

`show_copyable_text` is gated on the text channel, which is on by default, so a copy request works
without turning on GenUI. The stage caption (`update_display_text`) is plain and truncated and is
never a copy target. With GenUI on, the instructions carry `SPEAK_GEN_UI_TOOL_INSTRUCTIONS`
(`lib/system-prompt/gen-ui.ts`): the voice rules plus the shared per-type bullets for the types
Speak offers, so the model knows each block's fields instead of guessing them.

The prose says when to use a type; it is not the field contract. The `render_gen_ui` tool itself
carries that: its parameters restrict `type` to `SPEAK_GEN_UI_TYPES` and fix `version: 1`, and its
description holds one field signature per type, generated from the validating zod schemas by
`lib/speak/gen-ui-signature.ts` (about 2k characters instead of the ~26k-character JSON Schema
union). Before this, the parameters were an open object and the voice model guessed shapes the
validator refused, such as recipe ingredients as strings or a shopping-list group's `name`
instead of `category`. Execution fills a missing `version` and drops an `instanceId` that is not
a UUID rather than refusing a block whose fields are right.

## Seeing what a tool call did

Each tool call leaves one muted line in the call transcript, e.g.
`Tool render_gen_ui · failed · 120 ms — block.tldr: Required`. Background nanobots appear only when
they fail. A rejected call returns its field errors to the model so it can correct and retry once.
The server logs the same call once (`lib/speak/execute-speak-tool.ts`, tag `tool`) as a
structured record built by `buildSpeakToolTraceRecord` (`lib/speak/tool-trace.ts`): `event`
(`speak_tool_call`, or `speak_tool_rejected` for every refusal), `at`, `traceId` (the Realtime
call id), a hashed `session`, `surface` (`speak` or `stage`), `tool`, `error`, `issues`, `effects`
and `input`. `input` is the arguments' outline without content: keys, value types, string
lengths and array counts, with literals kept only for enum-like keys such as `type` and
`version`. To see why cards were refused, search the server logs for `speak_tool_rejected`.
An admin view over these records needs a store; that is proposed, not built.

## Notes

- **Resume UX is deferred** — deliberately unresolved, not an oversight. The history-recall row
  above describes a tool acknowledgment, not a resume design. See
  `organic-llm-hub/speak/open-questions.md`.
- Several rows describe tools **not yet reachable from voice** (memory, web search, restaurant,
  tasks, mermaid). They are specified now so behavior is decided before implementation, not
  retrofitted after. Current tool inventory: [README](./README.md#current-state-vs-text-chat).
- Panel default state — hidden until a tool fires, or always present but empty — is unresolved.
- Motion, timing, and presence for these states follow the
  [design backbone](../design/README.md); this doc does not restate them.
