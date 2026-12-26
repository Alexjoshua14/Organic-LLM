# Thread metrics export

Admins can download one of their own threads as JSON: **thread menu → Export metrics**. It covers
the whole thread, message by message, and holds numbers and reasons only, never message text.

- Route: `GET /api/admin/threads/[id]/metrics`, admin-only and limited to threads the admin owns.
- Format: `organic.thread-metrics`, version 1, built in `lib/thread-metrics/export.ts`.
- `summary`: totals, highlights, cache results by status and reason, models, tools, and tools
  that were offered but never used.
- `messages[]`: for a user message, when it was sent and its tokens. For a reply, tokens and cost,
  what filled the context (system prompt, memories, tool instructions, history), cache hit
  percentage with one line on why it missed, timing, each tool's calls, and each model call.

Billed and estimated cost are never added together. A stopped or failed reply has
`complete: false`, because its last model call is missing from its totals. Models called inside a
tool are not counted.

`null` means the value was not recorded. It never means zero.

## What is recorded, and since when

Per-call detail (`lastTurn.trace` in the saved context budget) is written once with the finished
reply. It is not streamed, and `loadChat` drops it when a thread opens. Replies saved before this shipped have no trace, so their call timing,
tool sizes and cache reasons are partly `null`. No migration was needed.

Cache reasons come from comparing a reply with the one before it (`lib/thread-metrics/cache-reason.ts`).
Each has a `basis` that says whether the cause was recorded or inferred.
