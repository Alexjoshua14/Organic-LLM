# Chat: LLM transparency in the UI

This document describes how the chat UI exposes what the LLM is doing—reasoning, tool use, and backend events—so users get insight into the “black box” instead of only seeing the final reply.

## Why expose the process?

- **Trust**: Users can see when the model is searching the web, using memory, or thinking, instead of wondering if it’s stuck or guessing.
- **Clarity**: Tool calls (e.g. web search) and their results (e.g. source list) are visible, so answers feel grounded.
- **Reasoning**: When the model uses reasoning tokens (e.g. extended thinking), the UI can show a “Reasoning…” state so users know work is in progress.

The same ideas apply to any backend-emitted data: notifications, step updates, or future signals can be surfaced in one place.

---

## Overview of the data flow

1. **Client (optimistic, on-device).** As soon as `useChat` records the user message (`status: submitted`), `ChatThread` paints a processing tail — “Reading…” — without waiting for the network. Target: first paint in the same turn as the user bubble, well under **250ms**, independent of connection speed.
2. **Backend** (e.g. `/api/chat`) runs `streamText` and uses a **stream writer** to push UI-oriented events alongside the normal message stream.
3. Events are sent as **custom data parts** on the UI message stream: `data-aiAction` and `data-notification`.
4. The **client** (`useChat` in `components/chat/chat.tsx`) receives these in **`onData`**, updates local state (e.g. `aiAction`), and passes that state into the thread. Stream labels replace the optimistic receipt (burn transition).
5. **Message UI** (`chat-message.tsx`, `chat-loading.tsx`) renders the current action (thinking, reasoning, search with sources, etc.) and message parts (reasoning vs text).

So: submit → optimistic receipt → backend emits → client `onData` → `aiAction` → components render.

---

## Backend: what gets emitted

### 1. `data-aiAction` (primary UI state)

The chat API uses `createUIMessageStream<ChatUIMessage>` and writes `data-aiAction` with a payload that includes:

- **`action`**: One of `ChatAIActionEnum` (see below).
- **`message`**: Optional short label (e.g. “Gathering context”, “Thinking…”, “Using tool: web_search”).
- **`sources`**: Optional (for search): list of `ExaSearchResultSource` so the UI can show “Searching the web…” and a collapsible list of sources.

**Where it’s emitted:**

- **Route start** (`app/api/chat/route.ts`):  
  `action: Processing`, `message: "Gathering context"` then later `"Thinking..."`.
- **Stream chunks** (`onChunk`):
  - `reasoning-delta` → `action: Reasoning`.
  - `tool-call` → `action: Tool`, `message: "Using tool: <toolName>"`.
- **Web search tool** (`lib/llm/llm-tool-kit.ts`):  
  When the tool runs and has results, it uses the injected `writer` to send `action: Search` and `sources` (so the UI can show live source list while the model continues).

The client maps specific tool names to richer UI:

- `web_search` → treat as **Search** and merge/display `sources`.
- `memory_search` → **Memory** (“Searching memories…”).
- Other tools → generic **Tool** (“Using a tool…”).

### 2. `data-notification`

Used for informational messages that don’t drive the main “action” pill (e.g. “Using model X”, “Request completed”, “Gathering context” in some paths). Emitted with `message` and `level` (e.g. `info`). Currently the client **receives** these in `onData` and can log them; they are **not** yet rendered in the chat UI. They are available for toasts, status bars, or debug panels.

### 3. Message stream: reasoning vs text parts

The AI SDK message stream can produce **message parts** with different `type` values:

- **`reasoning`**: Model is in a reasoning/thinking phase. When `state === "streaming"`, the UI shows a “Reasoning…” indicator (see below).
- **`text`**: Final answer text, rendered as markdown.

So the backend doesn’t only drive “current action” via `data-aiAction`; the **structure of the streamed message** (reasoning vs text parts) also controls what the user sees (e.g. reasoning placeholder vs actual reply).

---

## Client: how it’s consumed

### `onData` in `components/chat/chat.tsx`

- **`data.type === "data-aiAction"`**:  
  Parses `action`, `message`, `sources` and calls `setAiAction(...)`. For `Tool`, it derives the tool name from `message` and may set `action` to `Search` or `Memory` and merge `sources` for web search.
- **`data.type === "data-notification"`**:  
  Currently only logged; no state update for UI (ready for future use).
- **`onFinish`**:  
  Clears the current action: `setAiAction(undefined)`.

### Thread and message components

- **`ChatThread`** receives `status` and `aiActionPayload`. While the last row is still the **user** message (typical until the first assistant part arrives), it renders a standalone `ChatAIAction` immediately: optimistic “Reading…” from `status === submitted | streaming`, then whatever the stream sent. Resolver: [`lib/chat/optimistic-ai-action.ts`](../lib/chat/optimistic-ai-action.ts).
- Once an **assistant** row exists, the payload is passed only to that last `ChatMessage` (same as before).
- **`ChatMessage`** (assistant):
  - If the message already has **text parts**, it renders those and, for any **reasoning** part with `state === "streaming"`, shows the reasoning placeholder.
  - If there are **no text parts yet**, it renders **`ChatAIAction`** using `aiActionPayload` (so the user sees “Thinking…”, “Searching the web…”, “Reasoning…”, etc., until the reply arrives).

Do not wait for the first stream byte to acknowledge the send. Round-trip latency cannot meet the 250ms receipt budget on a slow connection.

---

## UI components (what the user sees)

Defined in **`components/chat/chat-loading.tsx`** and used in **`components/chat/chat-message.tsx`**:

| Action / Part              | Component       | User-facing behavior                                                                  |
| -------------------------- | --------------- | ------------------------------------------------------------------------------------- |
| `processing`               | `ChatThinking`  | Animated “Reading…” (optimistic) / “Gathering context” / “Thinking…”                |
| `reasoning`                | `ChatReasoning` | Animated “Reasoning…” (from `data-aiAction` or from a streaming `reasoning` part)     |
| `search`                   | `ChatSearching` | “Searching the web…” + collapsible “N sources” with titles/URLs when `sources` is set |
| `memory`                   | `ChatThinking`  | “Searching memories…”                                                                 |
| `tool`                     | `ChatThinking`  | “Using a tool…”                                                                       |
| (streaming reasoning part) | `ChatReasoning` | Same “Reasoning…” while that part is streaming                                        |

- **ChatThinking / ChatReasoning**: Use `ShinyText` for a subtle animated label.
- **ChatSearching**: Same label plus a collapsible list of `sources` (from Exa web search) so users see which pages were found.

---

## Types and enums

- **`ChatAIActionEnum`** (`types/ai.ts`): `Processing`, `Search`, `Memory`, `Tool`, `Reasoning`, `Typing`, `Errored`.
- **`ChatUIMessage`**: Extends `UIMessage` with optional `notification` and `aiAction` data part types (used for typing the stream).
- **`WebSearchStreamWriter`** (`lib/llm/llm-tool-kit.ts`): Minimal writer interface so the web search tool can push `data-aiAction` with `action: Search` and `sources` without depending on the full chat route.

---

## End-to-end example: web search

1. User sends a message with web search enabled. The thread shows the user bubble and an on-device “Reading…” tail in the same paint (`status: submitted`).
2. Route starts stream, sends `data-aiAction`: `Processing` (“Gathering context”), then `Processing` (“Thinking…”). The tail burns from the optimistic receipt into these labels.
3. Model decides to call `web_search`. Stream emits a `tool-call` chunk → route’s `onChunk` sends `data-aiAction`: `Tool`, `message: "Using tool: web_search"`.
4. Client maps `web_search` to `Search` and sets `aiAction` to `Search` (message can stay or be updated).
5. `createWebSearchTool` runs; when Exa returns, it uses `writer.write({ type: "data-aiAction", data: { action: Search, sources } })`.
6. Client merges `sources` into `aiAction` (and dedupes by source id). UI shows “Searching the web…” and a collapsible “N sources” list.
7. Tool result goes back to the model; model streams text. Message gets text parts (and possibly reasoning parts). UI switches from `ChatAIAction` to markdown + any “Reasoning…” for streaming reasoning parts.
8. On finish, `onFinish` clears `aiAction`.

So the user sees: gathering → thinking → “Using a tool” / “Searching the web…” with sources → then the final answer.

---

## Other backends (Aion, Remy, etc.)

- **Aion** (`lib/api/aion-handler.ts`) uses `data-notification` for steps like “Determining AI model selection”, “Gathering context”, “Request completed”, and step finish (with step payload). It does **not** currently send `data-aiAction` in the same way; the main chat UI that relies on `ChatAIActionEnum` is wired to the default chat route.
- **Remy** and other personas that use the same `useChat` + `onData` contract can expose the same UX by emitting `data-aiAction` (and optionally `data-notification`) from their stream.

---

## Context budget indicator

The Core Input donut (`ContextBudgetIndicator`) shows an estimate of the next send's share of the model window. The thin bar beside it shows the composition of used input, with matching source colors in both charts. Hover, keyboard focus, or tap reveals a section's tokens and percentage in a reserved two-line area.

**Locked (2026-10-09):** **Last send** displays provider-reported input, cached input, output, and cost across all model calls in the response. Cached tokens are a subset of input, not additional tokens. Missing usage remains unreported. Gateway billed cost takes precedence; the existing app price table supplies a clearly marked estimate only when the required token counts are available. This covers the main response's model calls, not auxiliary context-planning or background jobs.

**In context → Memories** counts distinct memory ids across the selected facts in the current system-prompt recall, automatic retrieval attached to packed messages when present, and successful `search_memories` / `list_recent_memories` outputs. Facts returned by tools count beyond preprocessing. Overfetch inventory and failed/pending outputs do not count. Overlapping sources count once in the total. The popover shows the total and source counts without a per-message breakdown. Automatic recall is retained on its activating user message and expanded for the model while that message stays in the history window; memory stamps remain hidden in the transcript. See [activated memories](architecture/decisions/20261002-activated-memories-on-user-messages.md).

**Main chat (`components/chat/chat.tsx`)** passes `useChat` messages into the hook and uses **client compose**:

1. On thread open / toggle change / post-stream `refreshKey`, the client POSTs `/api/chat/context-budget` with `mode: "scaffold"`.
2. The server returns a **numbers-only** scaffold (system / tools / summary / memory token counts, `activeToolNames`, optional `memoriesInjected`). No message text, summary text, or memory text is stored or returned for caching — and the server keeps **no per-user cache**. Scaffold polls do **not** include last-send metrics (memory search is off).
3. While typing, the browser composes the full estimate from that scaffold + local `threadMessages` + draft (`composeContextBudget`). Zero server calls per keystroke.
   - Token counts are cached per message object, so a recompose counts only new messages.
   - Counting starts once the page is idle (`countContextMessages`, `lib/idle-work.ts`) and runs through the background counter (`lib/chat/background-token-counter.ts`), never during render. After opening a thread, the estimate fills in once the page settles.
   - While a reply streams, the meter keeps the messages from when the turn started and updates when the reply finishes.
   - The tokenizer (`lib/chat/tokenizer.ts`, `o200k_base` only, the encoding gpt-5 uses) is never a static import of client code. The background counter starts a Web Worker (`lib/chat/tokenizer.worker.ts`) on the first count. The worker loads the tokenizer, builds it and counts, so none of that blocks input. If the worker can't start, errors, or doesn't answer within 15 s, counting falls back to a dynamic import of the tokenizer, counted in idle slices on the main thread. Until a count arrives, the draft count is approximate (about 4 characters per token).
4. A streamed `data-context-budget` snapshot (non-transient, stable part id) carries assembled estimates, opaque memory references, and `lastTurn.usage`. Each completed model step updates usage and memory-tool references. The client preserves those fields across scaffold refetches; the final snapshot is saved on the assistant message and hydrated on reload. Historical assembly-only snapshots do not masquerade as provider usage.
5. Client compose merges references from the stream and local message/tool parts, then removes those outside the selected context window. Arcadia uses the same token-window selector as its send path, including the server-persisted `lastSummarizedMessageId` sticky compact marker from the scaffold/stream budget (not a client-invented id). HUD data parts are excluded from token estimates, so instrumentation never counts itself as tool output.

**Trade-offs:** Another browser’s sends show up on next open or refresh — same as the chat UI. Scaffold fetch does one summary DB query per open/refresh; typing is local.

**Other CoreInput surfaces** that omit `threadMessages` keep the legacy `mode: "budget"` poll (full server assembly, including draft).

---

## Possible improvements

- **Notifications in the UI**: Surface `data-notification` (e.g. in a toast or a small status line) so “Using model X” or “Request completed” is visible.
- **Richer reasoning**: If the provider exposes reasoning content (e.g. decrypted reasoning tokens), show a collapsible “Reasoning” section or a short summary instead of only “Reasoning…”.
- **Tool results summary**: Optionally show a one-line summary or icon per tool call (e.g. “Searched: 3 results”) in the message, not only while streaming.
- **Aion / Remy parity**: Add `data-aiAction` (and possibly tool-specific writers) to other routes so all chat UIs can show the same transparency (search, memory, reasoning, tool).
- **Error state**: `ChatAIActionEnum.Errored` is set in `onError`; ensure it’s rendered (e.g. with `ChatThinking` or a dedicated error state) so the user sees that something went wrong.

---

## File reference

| Area             | File(s)                                                                         |
| ---------------- | ------------------------------------------------------------------------------- |
| Stream emission  | `app/api/chat/route.ts`, `lib/llm/llm-tool-kit.ts` (web search writer)          |
| Client state     | `components/chat/chat.tsx` (`onData`, `aiAction`, `setAiAction`)                |
| Thread / message | `components/chat/chat-thread.tsx`, `components/chat/chat-message.tsx`, `lib/chat/optimistic-ai-action.ts` |
| Action UI        | `components/chat/chat-loading.tsx` (ChatThinking, ChatReasoning, ChatSearching) |
| Context budget   | `hooks/use-thread-context-budget.ts`, `lib/chat/context-budget.ts`, `lib/api/main-chat-context-budget.ts`, `app/api/chat/context-budget/route.ts` |
| Types            | `types/ai.ts` (ChatAIActionEnum, ChatUIMessage)                                 |
| Prototype / dev  | `app/sandbox/prototypes/llm-states/page.tsx` (all action states in one place)   |
