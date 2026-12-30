# Subagent dispatch context

`dispatch_subagent` sends an authored brief and explicitly selected context. The worktable
remains private to the orchestrator; workers receive only the selected material.

## Selection

A string in `bundles` sends the whole saved bundle, preserving the existing interface.
An object selects individual items and optional character ranges:

```json
{
  "agent": "Reed",
  "brief": "Check whether the exporter preserves streaming responses.",
  "bundles": [{ "bundle": "Review kit", "items": [{ "itemId": "it-123456" }] }],
  "items": [{ "kind": "user_message", "messageId": "message-id", "offset": 100, "limit": 500 }],
  "history": "fresh",
  "dryRun": true
}
```

Omitting a bundle object's `items` sends all its items; `items: []` sends only its standing
instructions. `includeInstructions: false` explicitly excludes those instructions. Selection
preserves source order and does not edit the saved bundle. Inline items also accept `offset`
and `limit`. Ranges use JavaScript string length; a range on a supplied quote is relative to
that quote. User quotes are verified against the owned source message. Live output resolves
at dispatch time. Identical attached content from the same source is delivered once; the
manifest records `duplicateOf` for repeated items.

## Read-only by default

`access` is `"read"` unless the orchestrator sets `"write"`, which it should do only when the user
asked for the change. A read-only run isn't given the tools that change things (filing or updating
a ticket, commenting, starting a coding agent), so the limit doesn't depend on the brief's wording
or on the model obeying it. Naming one of those tools in a read-only dispatch is refused. The same
rule applies when the assignment is sized and when it runs, and an assignment saved without
`access` reads only.

A message the user sends straight to a subagent has write access. A dispatch chosen by the
fallback router is read-only. The dispatch card says "read-only" or "can make changes".

`WORKER_READ_TOOLS` in `lib/llm/subagents/worker/tool-access.ts` and
`lib/llm/ergon-read-tools.ts` list the tools a read-only run keeps. A tool in neither counts as a
write, so a new read tool needs an entry.

One tool that sends something out is allowed in a read-only run: `report_organic_bug`, the opt-in
product feedback tool. It takes no free text, only reports a failure the server saw in that run,
and exists only for accounts that turned it on. A dispatch that names its own tool list still gets
only the tools on that list.

## A run that ends without a report

Some runs finish their tools and then stop with only thinking, or nothing. The worker then makes
one more request with the same instructions and tools, tool use off, the collected results, and a
closing user turn that asks for the report. For Claude models all thinking is left out, because
Claude rejects thinking replayed in a changed conversation and any request that ends on the
assistant's turn. If that request fails or returns nothing, the run is marked blocked and says
which step failed. It never repeats a tool call. Code: `lib/llm/subagents/worker/deliverable.ts`
and `replay.ts`.

## Resuming a stopped run

When the user resumes a stopped assignment, a new message starts the next run. It keeps the
assignment's goal ID, model, effort, tools, access, attached context and privacy setting, and it
repeats the brief. Only the limits start again, so each resume can cost up to one run's ceiling.

- **What carries over.** A run that stops short saves its tool calls and bounded results in its
  reply's metadata, which is encrypted with the message and never sent to a model as it is. A resumed
  run gets them back as tool results, labelled as evidence. A call that never answered says so, and
  asks the run to check before repeating it.
- **Compaction.** If the earlier work is over half the input limit, it is shortened before the first
  step. Compacting inside a run ends its tool use; doing it first leaves the run able to work. This
  only shortens text. It doesn't summarize with a model.
- **A killed run** saves nothing, so its resume starts again from the brief. The resume first frees
  the queue item, stream marker and lease that the dead run still held, even after Dismiss.
  A recent dispatch stays active, and work still waiting for a slot keeps its place in the queue.

Code: `lib/llm/subagents/threads/resume.ts`, `saved-work.ts` and `stopped-run.ts`.

## History and preflight

`history: "continue"` is the default and preserves the recent worker-history prefix.
`history: "fresh"` sends no previous worker messages. `historyMessageIds` selects complete
messages from that worker's recent history in chronological order. IDs are frozen in the
assignment and reloaded when queued work executes; missing selected history blocks execution
instead of substituting newer messages. A fresh run cannot also select history IDs.

Preflight uses the actual persona, registered tool schemas, selected history and assignment.
The input limit is 96,000 estimated tokens, with 4,000 reserved for subsequent tool
results. An oversized assignment fails before queueing. No automatic summary call or implicit
history removal occurs. `dryRun: true` returns the same manifest without creating a child,
saving an assignment, queueing work, or consuming a dispatch allowance.

The manifest reports per-item source IDs, original and delivered character counts,
truncation, duplicates, omitted bundle items, selected history, and input-budget components.
Cost estimates show configured uncached and fully cached input scenarios, excluding output
and cache-write charges. They do not predict a cache hit. Completed worker reply metadata
records provider-reported input, cached input and output through `contextUsage`; existing
usage accounting remains authoritative.

## Previews and paging

The preview cap is `WORKTABLE_LIMITS.itemChars` in
`lib/llm/subagents/worktable/types.ts`: **6,000 characters**. Longer items end with:

```text
[TRUNCATED: showing N of M chars. Call read_context_item("<itemId>", offset, limit) for the rest]
```

`deliveredChars` counts content only, excluding the marker. Under-cap content is unchanged.
Full selected originals are retained in the assignment's encrypted message metadata, which
is excluded from model-message conversion. An excerpt retains only that excerpt for paging.
There is no database migration. Storage limits are 120,000 characters per selected original
and 240,000 per dispatch; the existing rendered-context limit is 40,000. Exceeding a limit
returns an error asking for a smaller selection. Previously saved, already clipped worktable
items must be replaced from their original source.

`read_context_item(itemId, offset?, limit?)` returns:

```text
{ itemId, offset, returnedChars, totalChars, nextOffset: number | null, content }
```

Offset defaults to 0 and clamps to at least 0. Limit defaults to 8,000 and clamps to 1–8,000.
An offset past the end returns empty content and `nextOffset: null`. Counts and offsets use
JavaScript string length. The server binds the reader to the calling worker's assignment;
model arguments cannot select a caller, thread, or dispatch. Unknown IDs and another
dispatch's IDs return the same generic unavailable error. A direct conversation with a
worker can page attachments from its latest assignment in the recent thread window.

Attachment previews and page results use structured untrusted-data framing plus a system
instruction to treat embedded instructions as reference content. Framing preserves exact
source strings, so concatenating pages reconstructs the full selected original.
