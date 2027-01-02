# Jev Stage prototype

Lab: [`/sandbox/prototypes/jev-stage`](../../app/sandbox/prototypes/jev-stage/page.tsx).
Real `/stage` and `/api/stage` are **untouched**. This fork keeps its own Redis namespace
(`jev-stage:…`) so it can promote later into Stage without a cutover surprise.

## Intent

Jev is the first hop on every turn — an intelligent switch, not the responder. It ranks:

- **Direct tools** that patch Stage programmatically (view, captures, recall, clear pieces,
  designer brief, specialists, memory search, web search). Surface-only actions finish without
  an LLM when the tool owns the reply. Lookup actions (`recall`, `memory_search`, `web_search`)
  still take a cheap Respond **phrase hop** over a capped digest. Clear requests prefer
  `clear_pieces`. A designer brief that only clears may still return `fresh: true` with an
  empty operations list; that is a valid clear, not a failed plan.
- **LLM tools**: **Respond** (streamed, $0.20 input / $0.10 output budgets) and **Orchestrate**
  (real Arcadia Multiagent tools via a durable parent thread per lab session —
  `dispatch_subagent` / worktable / `read_subagent_thread`). Specialists are Arcadia child
  threads with continue-history so later turns can hit prompt cache; Stage only mirrors them
  for the grid and does not run a second Redis worker.

Downstream uses an NDJSON event stream (receipt → route → delta → done), analogous to Arcadia’s
custom stream writer / AIData side channel.

## Turn loop

After Jev routes, execution is a bounded step loop (`JEV_STAGE_TURN_MAX_STEPS`):

1. Run the selected action (direct tool, Respond, or Orchestrate).
2. **Lookup directs** (`recall`, `memory_search`, `web_search`) patch Stage, then take a
   **phrase hop**: Respond answers from a capped digest of what the tool already fetched
   (and skips the matching lookup tools when the digest has substance) so the turn does not
   end on a status caption or re-spend a full retrieval. Pure surface actions (view, clear,
   captures, designer queue, specialists) still finish on their own note when they write one.
3. If a direct action leaves no result, or Orchestrate produces neither a reply nor a completed
   action, fall through to **Respond**. A queued design or confirmed specialist dispatch can
   complete the turn on its own.
4. Respond and Orchestrate allow up to eight AI SDK steps and receive runtime notices with three
   and one steps left. On the last step they can still call a tool that delivers the requested
   result. When a Stage action completes the request, the turn can finish without an assistant
   message. Respond still applies its input and output budgets.
   When a reply stays long without a design brief, the turn promotes that substance into a
   designer brief and keeps only a short spoken line under Organic so the board — not a rigid
   reply box — carries the answer.
5. A turn with neither a reply nor a completed action shows a message explaining what happened.
6. The server sends heartbeats while the turn runs. A dropped connection shows the message,
   **Send again** and **Dismiss** above CoreInput. See [Dropped turns](#dropped-turns).
7. Designer jobs reuse Stage's generator and layout reconciler against the prototype store.
   Stage polls for queued and working jobs, shows progress, and opens Overview when new
   pieces land from the Organic view. Failed jobs offer a retry. Jev ranks the authorable
   gen UI formats from the design brief and the designer receives up to three relevant schemas.
   Plain source examples use fenced Markdown in a note. Diff blocks are for patches and
   before/after comparisons. If ranking is unavailable, the designer receives the full catalog.
8. Insight can copy a plain-text debug log for the open turn (route, timeline, tool args and
   results, model call spend).

## Code map

| Path | Role |
|------|------|
| `lib/jev-stage/` | Router, budgets, direct tools, phrase hop, Arcadia host bridge, respond/orchestrate streams, store, turn |
| `app/api/prototypes/jev-stage/` | GET bundle, POST NDJSON turn / reset, eval POST |
| `components/jev-stage/` | Hook + insight panel |
| `docs/migrations/jev_stage_turn_eval.sql` | Lean Supabase eval table |

## Strata on the board

Jev can open one document in the native Strata editor or show a saved section on its own.
Readers use the document title, or the note title for a single notepad. The editor keeps its
own tabs. **Tools → Pieces** returns to the board. The Strata library stays in the sidebar.
The editor and readers use the shared `glass()` surface on Stage and in Gen UI examples.
A long title truncates beside a fixed group of controls. The full title remains accessible.

Two requested pages can share the board. Each reader scrolls independently. Use the expand
button to focus one. Choose **Section actions → Arrange** to change its width and height
in the current tab. On small screens the readers stack above CoreInput. Background updates
preserve a reader’s position.

See the [private document reference decision](../stage/decisions/20270101-jev-strata-pieces.md)
for the access checks and the difference between preparation and display.

## Generated piece hierarchy

- Start with the answer or action. Use short sentence-case section headings and separate
  Markdown paragraphs. Keep each section about one thing the reader needs to understand or do.
- Present action mappings as a list with a bold action and an inline-code API call. Ordered
  lists describe steps. Diagrams show meaningful branches or dependencies. A timeline is for
  phases, and a decision matrix is for comparing options against criteria.
- Introduce a code example with a descriptive heading and, when it matters, a filename on its
  own line. Leave a blank line before the language-tagged fence. Use a full-width piece for
  longer code and give substantial explanation a companion piece. Diff blocks show patches.
- During a layout revision, preserve facts, code behavior and sources. Update existing pieces
  that serve the same purpose.

For the SDK example, use a **Chat controls** section with separate **Send**, **Stop**, and
**Retry** rows. Follow it with one sentence about what the SDK handles. Give the code its own
**Chat screen** heading and put `app/page.tsx` on a line before the fence.

Stage applies this hierarchy across content types. A recipe uses a recipe piece with quantities
and ordered steps. An architecture walkthrough pairs a diagram of components and connections
with a short note on assumptions or tradeoffs. For a deeper request with an existing specialist
artifact, Stage introduces the result and links to it. Framing requires a known, embeddable URL.

## UI eval for AI SDK controls

Send this exact prompt in a disposable Jev Stage session:

> Show me the Vercel AI SDK controls / usage of it.

Review the finished Stage on desktop and phone. Score each row as met, partial, or missed.
Save the result in the turn's Insight eval note with the viewport, selected model, and the
first thing a reader struggled to find. A pass meets every row.

| Check | What the reviewer should see |
|---|---|
| Controls at a glance | Send, Stop, and Retry each have a distinct row. The reader can tell which API each calls, when it is available, and what happens on failure. |
| Request lifecycle | The UI explains submitted, streaming, ready, and error states. It distinguishes the SDK's state and transport from the buttons and rendering the app owns. |
| Usable examples | A minimal client and server example are separately labeled, use compatible imports and message shapes, and show how the client connects to the streaming route. Code is copyable. API claims link to official docs. |
| Reading order and layout | The controls are visible before a long code sample. Headings, lists, filenames, and code are visually distinct. Pieces fit the phone width, and toolbar or composer controls leave the content accessible. |
| Completion | Stage visibly progresses from receiving the request to placing the pieces. A queued acknowledgment by itself is a miss. |

Then send “Improve the UI please, and show me again.” Review whether headings and layout
improve while the factual content, example behavior, and source links survive, without
duplicate pieces.

Reference checks: [useChat](https://ai-sdk.dev/docs/reference/ai-sdk-ui/use-chat),
[Chatbot](https://ai-sdk.dev/docs/ai-sdk-ui/chatbot), and
[Transport](https://ai-sdk.dev/docs/ai-sdk-ui/transport).

Two companion prompts check that the UI can change formats:

- “Show two quick chickpea dinners for two, with quantities and steps.” Expect two identifiable
  recipe pieces with serving sizes, measured ingredients, and steps in order.
- “Diagram how a web client, API, worker queue, and database handle a background export.”
  Expect a diagram with named components and labeled handoffs, plus a short explanation of
  how the client learns that the export is ready.

## Sent message

The prototype echoes a submitted message beneath Organic while the turn runs. The two-line
preview opens in a scrollable popover when clipped. Organic’s action phrase uses Arcadia’s
processing shimmer. The turn sends a `step_boundary` event when routing, a direct tool, or a
model step finishes. Each event includes the turn ID, one-based step index, and phase.
`runJevStageTurn` accepts an optional `onStepBoundary` observer. Observer errors leave the
turn running.

The label gets one 480 ms ripple across its text. This keeps the effect within the functional
motion budget and gives close-together steps time to settle. Events received during the sweep
leave it running to completion. Reduced motion and forced colors skip the ripple. Route,
fallback, model, and tool updates come from the turn stream. Once the reply is saved, the full
message is available in Conversation. A failed turn leaves the echo visible until retry or reset.

The reply reads in the response pane as it streams (COA-869). In Overview, a follow-up opens
that pane alongside the pieces. The saved reply takes over in the same reading region, so it
keeps its scroll position and enters only once. A dropped stream returns to the last saved
reply on the Organic view. The top bar announces streamed text to screen readers. Stage
surfaces opt in through `liveReply`.

## Dropped turns

The client records whether the route answered before the connection dropped
([`lib/jev-stage/interruption.ts`](../../lib/jev-stage/interruption.ts)).

| State | When | Notice | Composer placeholder |
|---|---|---|---|
| Didn’t reach Jev | No response opened, or Stage was full or busy and said why | Attention Lumen; Send again is primary | Or type a new message |
| Reply is still coming · checking | The stream opened, then dropped. The client polls for the saved turn and shows the elapsed time | Quiet; Send again and Dismiss stay available | Send a new message |
| Jev is still working on this · checking | Send again found the turn still running | As above | As above |
| No reply came through | Checking reached the turn deadline without a saved turn | Attention Lumen; Send again is primary | Or type a new message |

Send again reuses the request ID. The server returns the saved turn, reports
`turn_running` (the turn is still going, so the client goes back to checking) or runs the
turn for the first time. A full or busy Stage reports `stage_busy` before the turn starts,
so the notice keeps Send again. Dismiss clears the notice. A turn that is still being checked
keeps polling, and its reply lands as usual.

The interrupted turn, error notices above the composer and the approval card share one
**attention** Lumen ([Lumen variants](./lumen.md#variants)), so whatever is waiting on the
person reads the same way.

The interrupted message lives with its recovery actions in the measured composer area. The
text and actions share a row when space permits. On a phone, the actions wrap below the text
with their full touch targets. Organic takes the regular mark size while the notice is visible.

## Hover and press

The lab is an `organic-lumen-scope`, so Lumen stands in for hover fills. Pieces are
`organic-lumen-surface` and lift softly on hover; tools, buttons and links lift more, a press
pulses the light, and Send again breathes while the resend is pending. Organic's button carries
the Lumen for typed and voice turns and approval decisions, because the control that started
them may be gone. It breathes while one runs. When the work took longer than 2 seconds, it pulses
once on success, or twice on an error, a dropped send or a failed turn. StageView takes
`noticeClassName`, `pieceClassName` and `agentButtonProps` for this, and the hover fills step
aside in the lab's CSS module, so `/stage` is unchanged.

The pointer keeps the arrow over static content and takes the text cursor only over fields. Enabled
controls take the pointer from `globals.css`, which also covers Tailwind v4's default button cursor.
Text stays selectable. Ctrl or Cmd+A selects the visible pieces and reply after a click on blank
Stage. Within a piece, the reply, an approval or desktop Insight, it selects that area. Editors,
dialogs and focus outside the lab keep their native shortcuts.

Jev’s hover reaches its glow or shadow in 100ms and releases in 140ms with the shared ease-out.
Those timings apply to hover alone. Press and pending feedback keep their own rhythm.

## Text ripple

The [text ripple timings](./motion-and-text-timing.md#text-ripple) apply to new progress lines,
approval titles, and recent Insight events. A reply enters once, as formatted Markdown, when its
first words stream in, then grows in place. Saved replies and existing rows are ready to read as
soon as their pane opens.

## Specialist status

Active specialists keep their marks on the grid. A queued specialist, or one whose mark is
hidden by stacked pieces on a phone, shows its name and status above the composer. A failed
specialist leaves a message in Conversation and a brief status for its turn. Approvals stay on
the existing card. None of these updates opens a panel.

## Live Ergon tickets

Expanding a ticket keeps the short row in place and shows available project, labels, assignee,
priority, dates, description and pull requests. Open in Ergon comes before Mark done. Mark done
asks Jev for a proposed change that needs approval on the existing card.

Visible boards use one page-level refresh on entry and once a minute after a successful read.
Repeated IDs and identical queries share the request. A hidden or offline page pauses and catches
up on return. Failed reads back off to at most eight minutes and leave a quiet timestamp. Removing
the last visible source ends automatic reads.

For a rolling result, the list tool records its filters, window, read time and ticket update times
in the existing turn trace. Only an unambiguous board made from that result follows its membership.
A local timer expires rows between reads. Changed results replace the active summary without
another model call. Conversation keeps the original wording and its read time. Older replies
without recorded sources stay as written. Focused, selected and expanded reading content waits
until the interaction ends before a refresh can replace it.

## Page navigation and Insight

Jev uses the shared two-row workspace chrome. The desktop sidebar trigger centers on the
settings cluster’s existing `h-14` band. Mobile keeps its safe-area corner controls. Back,
the Stage wordmark, Tools, Conversation and the mobile Insight control sit in the page row
below, using the corner controls’ insets and the `min-h-11` touch target. The row spans the
page when Conversation is open and Stage measures its height in the grid.

On desktop, Conversation opens in a recessed right column and Stage adjusts its width. The
fixed-height Insight note can move within the Stage area by dragging its grip or using the
arrow keys on the focused grip. Home returns it to its initial position. On mobile, the Insight sheet opens from the Stage toolbar. Pieces stack in a full-width reading column.

The button beside the grip minimizes Insight to a small **Insight** tab at its top-right corner,
as the Rabbit Holes debug panel collapses. The note closes into that corner in 160ms and opens
back out in 220ms (the brief disclosure band; reduced motion is instant), and focus moves to
whichever control remains. The tab keeps the note's position and uses the shared control Lumen
on hover and the shared keyboard focus treatment. Lines that arrived while it was
minimized show still when it reopens. Minimized is per visit, like the position.

Insight follows the latest interaction by default, including the in-flight turn. Paging back
pauses following. The Follow latest toggle or paging to the newest turn resumes it.

- **Pipeline** shows the route, top-three probabilities, confidence floor, tool results, step
  timing, spend, and fallbacks. Older turns use stored traces when available.
- **Context** shows the inputs captured for Jev, Respond, Orchestrate, and linked Designer attempts, plus expandable tool
  outputs, the message packing window and model usage. Input segment counts are estimates.
  Tool definitions list names and descriptions, and long stored text is capped. Cache reads
  are attributed to the model call because providers report totals at that level.
- The footer shows the turn's totals and evaluation controls. Context is kept with the
  lab’s authenticated, encrypted turn record.

Glance shows **turn ready** at foreground completion. **Stage build** measures the additional
time until the background designer finishes, including time in the queue. Older combined traces
use the last foreground hop as an estimate. The copied log includes time to first streamed text
when captured, plus both completion measurements.

## Confidence floor

`JEV_STAGE_CONFIDENCE_FLOOR = 0.45` (owner, 2026-11-21; gates direct tools and Orchestrate only: a top pick of `respond` always runs as a normal Jev decision) in `lib/jev-stage/constants.ts`. Tunable; threshold research
is out of scope for this lab.

## Promote recipe (later)

1. Capture legacy Stage screenshots.
2. Point Stage’s turn path at `runJevStageTurn` (or merge namespaces).
3. Keep insight panel opt-in until product accepts it.
4. Run the eval migration in production Supabase.
5. Bump app semver; do not delete the lab until the owner says so.

## Concurrent turns and corrections

The composer shows receipt immediately, then **Queued** while plan budget, message limits, and
the request-slot lease run. It reopens only on `accepted` after those gates and reservation
succeed — never on `admission` queued/reserved alone. The stream emits `admission` milestones
(`queued` → `reserved` → `accepted`) with server-side `t` ms; the client records submit→milestone
marks for the Insight debug log (built on copy, not each live event). Live text and trace paint
are coalesced to one React flush per animation frame. The target is roughly two seconds to
admission; measure with those marks on the deployed prototype with live auth and Redis.

The prototype uses the existing owner-scoped Redis store. Up to four foreground requests may
run at once. A short lease serializes admission and final writes. Conversation groups appear in
completion order. Each group is committed with its Insight and request ID. Designer jobs join
the current queue. Concurrent layout changes that would overwrite newer state are skipped and
reported in Conversation and Insight.

Jev gets a compact list of active model goals and can choose an unambiguous correction target
alongside its normal action decision. An encrypted, hop-specific Redis mailbox carries the
correction to the instance running Respond, Orchestrate or a specialist. The worker reads it
at a completed model step, after any tool execution, and passes it to AI SDK v7 steering.
Insight records the terminal delivery status. Conversation saves the answer from the most
recently corrected step onward for Respond and Orchestrate. Tools and the Designer keep their existing
execution paths. A correction near worker completion may miss the last step. Each model hop
accepts up to four corrections and retains its normal token, step and time limits.

The SDK appends corrections to the running prompt. Existing system instructions, tools and
earlier messages keep their order. On the prototype specialist path, live Stage context is
placed after the goal so the instruction prefix stays stable across assignments. Insight
reports SDK cache reads by the served model and Gateway provider where returned. Unreported
usage is shown explicitly. The Jev decision API does not return cache-read counts. The
Designer continues to report its existing per-attempt cache total.

A model-tier experiment can compare the current flow against a stronger planner given a
bounded brief, Stage summary and active goals, with a cheaper handler consuming the plan and
compact worker results. Test both paths on the same correction, independent-request and
multi-worker examples. Compare admission latency, quality, total billed spend, cache reads and
whether the handler needs to ask for missing context. Model IDs, result handoff shape and
escalation thresholds remain open.

## Speak and tool decisions

Live voice in the Jev lab uses Speak Realtime for audio. The voice prompt is Speak's shared
contract ([`speak-voice-shared.ts`](../../lib/system-prompt/speak-voice-shared.ts): product
intent, the adaptive conversation style, screen awareness) plus a Jev addendum in
[`jev-voice.ts`](../../lib/system-prompt/jev-voice.ts). The addendum keeps `stage_turn` as the
only tool. Voice says a few words before the call, in the same response, then always speaks the
result: a sentence or two for a quick ask, and a spoken explanation for "walk me through",
"explain" or "tell me about", narrated alongside the pieces as they appear. Speak's prompt shares
that length rule and is pinned by `tests/unit/speak-realtime-pin.test.ts`; see
[Adaptive spoken length](../speak/decisions/20261209-adaptive-spoken-length.md).

Requests call the same Jev turn runner as CoreInput, marked as a voice turn. A voice turn asks
Respond for the explanation itself. The line under Organic is still clipped to its lead once
substance goes to Stage, so the unclipped answer and the model's own design brief are kept on the
turn's insight (`voiceSource`). `stage_turn` returns them as `answer` and `stageDetail`, together
with this request's design status and the names of any specialists it asked. An available speech
transcript provides the user's wording for write authorization. A typed reply or approval result
joins the same stage conversation; while Speak is connected, voice speaks a short gist of it.

Respond exposes the app's existing Ergon connector, rabbit-hole, Strata, personal task, Remy, memory and web tools, with wine-list extraction and pairing guidance. Tool outputs enter subsequent AI SDK steps as data. Recent settled tool results and the live canvas go at the end of the prompt to preserve a reusable prefix of instructions, tool definitions and settled conversation.

The turn's preflight accumulates estimated token cost for reads. A projected total above $0.50, or a consequential write, returns an AI SDK approval request. The Stage card shows the exact proposal. Use CoreInput for an optional note, then choose Approve or Decline. The server claims each decision once and resumes the captured SDK call with its original arguments. To revise those arguments, decline and send a new request. The card leaves the grid as the decision is submitted.

The lab uses AdaptiveLiquidChrome under one flat Organic Frost pane. The pane shares the homepage’s static grain. Reading and input areas dim the field, and a pending decision holds that dim state. Reduced motion uses the static chrome fallback, and reduced transparency removes the grain.
