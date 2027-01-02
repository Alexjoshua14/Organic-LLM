# Chat tools

Organic LLM’s chat assistant does more than stream text. It can search memory and the web, pull older thread history on demand, render structured UI blocks, drive a live kanban board, and publish validated Mermaid diagrams—all wired through the Vercel AI SDK `tool()` API and compiled per request.

This guide is the product-facing catalog. Implementation lives in [`lib/llm/compile-chat-tools.ts`](../lib/llm/compile-chat-tools.ts), with individual tools in [`lib/llm/llm-tool-kit.ts`](../lib/llm/llm-tool-kit.ts), [`lib/llm/gen-ui-tool.ts`](../lib/llm/gen-ui-tool.ts), [`lib/llm/kanban-tool.ts`](../lib/llm/kanban-tool.ts), and experience-specific modules under [`lib/llm/`](../lib/llm/).

**Raw tool details are dev-only.** Gen-ui tool components show a tool's raw payload only in a
local development instance (`SHOW_TOOL_DETAILS` in
[`lib/chat/tool-details-visibility.ts`](../lib/chat/tool-details-visibility.ts)); previews and
production never do. New tool UI follows the same rule — see
[Rabbit-hole tool presence](design/rabbit-hole-tool-presence.md#tool-details-are-dev-only).

---

## How tools are assembled

On each chat turn, `compileChatTools()` builds a `ToolSet` plus a **Tool Instructions** appendix for the system prompt. The chat route passes in user toggles and an optional experience token; the compiler turns those into capabilities:

| Setting | What it enables |
|---------|-----------------|
| `useMemory` | Long-term recall on demand — vector search over Mem0/Qdrant with relevance tiers and L1 cache, instead of injecting the full corpus every turn. |
| `useSearch` | Fresh web context — [Exa](https://exa.ai) natural-language search with highlight excerpts (not full pages); cited sources stream to the thread. |
| `useGetMoreMessages` + `chatId` | Deep thread access when the last-N window and rolling summary are not enough. |
| `experience` | Main chat and Arcadia can search and edit Strata sources. **Delphi** has a memory workflow. **Arcadia** and **topic explore** add Mermaid and Gen UI, with kanban for **Ergon** and event meals for **Remy**. **Strata hub** has navigation and title search. **Strata page** has optional knowledge graph tools. |
| `useKnowledgeSearch` | On **Strata page** only — experimental knowledge-graph tools; persistence is incomplete, so summarizing page content is usually better. |
| `useResearch` | Server-selected Lyra persona: a dedicated [research toolbox](../lib/llm/subagents/research/README.md), evidence ledger and browsable reports. |

Many tools accept a **stream writer** so the UI can show live state—search sources, tool labels, kanban commands—while the model continues. See [Chat LLM transparency](./chat-llm-transparency.md).

Parallel tool calls are encouraged when searches are independent (e.g. memory + web in one turn) to reduce latency.

---

## Write receipts

A model write tool may call something saved only after the record was read back through the same
account and matched. The result carries `receipt` (or `receipts`) with `store`, `id`, `timestamp`
and `status`: `verified`, or `pending` with a `reason` and the names of the unconfirmed fields.
A pending result has no success flag and tells the model not to repeat the write. Nothing is
queued, retried or stored for it.

| Write | Read back with |
|-------|----------------|
| `commit_memory` | The one record the write returned, read by id; verified only when its owner is this user and the stored (redacted) text matches |
| `ergon_save_issue`, `ergon_save_comment` | `get_issue` over the user's own Ergon connection, comparing each sent field |
| `manage_tasks` | The user's task list, comparing each sent field |
| `create_rabbit_hole`, `create_rabbit_hole_node`, `generate_rabbit_hole_node` | The owned session: the node, its question and parent. Not its article |
| `create_strata_page`, `append_strata_block`, `update_strata_block` | The owned page and revision, including the saved source and its verbatim text parts |
| Strata knowledge graph writes | No storage exists, so they report that nothing was saved |

The memory, Ergon and rabbit hole tools refuse placeholder text and empty required content.
For those tools an empty optional field counts as omitted on create. On a task update, empty notes
still clear them. To blank a ticket field, use `clearFields`. `ergon_save_issue` refuses to set and
clear one field at once. `WRITE_RECEIPTS_DISABLED=true` restores unverified writes for those tools.
The Strata source tools always verify writes and preserve explicitly empty fields.

Not covered: background memory ingest, Stage capture memories, DMZ intake, and the meal
planning tools.

- Implementation: [`write-receipts.ts`](../lib/llm/write-receipts.ts)

---

## Core tools (main chat)

These are available when the corresponding chat settings are enabled and the experience is not Delphi-only.

### `search_memories`

Vector search over the user’s long-term memory (Mem0 / Qdrant). Relevance tiers and caching keep context useful without sending the full corpus every turn.

Memory text is **encrypted at rest** in Qdrant (AES-256-GCM via [`EncryptedVectorStore`](../lib/memory/encrypted-vector-store.ts)); embeddings stay unencrypted so vector search still works. The server decrypts hits before returning them to the model. See [E2EE overview](./e2ee.md).

- Implementation: [`createMemorySearchTool`](../lib/llm/llm-tool-kit.ts) → [`lib/memory/operations.ts`](../lib/memory/operations.ts)

### `list_recent_memories` (Arcadia / topic explore)

Wall-clock list of memories **created or updated** in the last **hour** or **day**. Use for “what’s new” digests; use `search_memories` for topical recall. Mem0 has no `since` filter here — the tool rate-limits a getAll, filters on timestamps, and caps the return set (~50).

- Args: `{ window: "hour" | "day" }`
- Implementation: [`createListRecentMemoriesTool`](../lib/llm/llm-tool-kit.ts) → [`getMemoriesForUser`](../lib/memory/operations.ts) + [`filterMemoriesSince`](../lib/memory/recent-memories.ts)
- Registered when `useMemory` and experience is Arcadia-style (`arcadia` | `topic_explore`)

### `web_search`

[Exa](https://exa.ai) natural-language search (built for how AI assistants search and read the web) with `type: auto`, ~3 results, and `contents: { highlights: true }` — query-relevant page excerpts, not full text — streamed as cited sources.

- Implementation: [`createWebSearchTool`](../lib/llm/llm-tool-kit.ts) → [`searchWebWithQuery`](../lib/exa/client.ts)

### Deep history

On-demand retrieval when the last-N window and rolling summary are not enough (token-capped):

| Tool | Used when |
|------|----------|
| `get_more_chat_history` | User refers to earlier turns; pass a limit (e.g. 5–10). |
| `get_full_chat_history` | User explicitly wants the whole thread or a full recap (up to ~24k tokens). |
| `get_messages_from_date` | User asks what was said on a specific date (`YYYY-MM-DD`). |

Requires `useGetMoreMessages` and a `chatId`. See also [Context building](./architecture/context-building.md) and [Thread & session architecture](./thread-session-architecture.md).

---

## Arcadia-style affordances

*Arcadia is the sandbox where chat goes beyond prose — the model can publish diagrams, structured UI blocks, and live boards so replies are easier to scan, compare, and act on in-thread.* See [Arcadia](./arcadia.md).

Registered when `experience` is **arcadia** or **topic explore**. GitHub read tools are **arcadia**, plus main chat for the [gated case below](#who-gets-the-github-tools).

### `github_repo_overview`, `github_recent_commits`, `github_pull_requests`, `github_pr_status`, `github_read_file`

Read-only GitHub access for an allowlisted repository. The user-selected chat model calls the tool. When the payload is larger than a short passthrough, a smaller zero-data-retention gateway model (Luna, the Terra alias, Haiku, or Kimi K2.7 Code) distills it. [Jev](https://vercel.com/ai-gateway/models/jev) (`typesafe-ai/jev`) picks fidelity — summary, excerpts, or a capped raw slice — when the caller leaves fidelity on `auto`. A deterministic heuristic runs when Jev is unavailable.

`raw` still caps the slice returned to the main model. Repository text is treated as untrusted data. The deployment token cannot read a repository that is absent from `GITHUB_READ_ALLOWLIST`.

Credentials, in order (COA-506, [`lib/github/app/`](../lib/github/app/)):

1. **The user's GitHub App connection.** The installation whose account owns the repository mints a token that lasts under an hour, covers that one repository and carries read-only permissions (contents, metadata, pull requests, checks, statuses). The user's own token must first be able to read the repository, so installation access never exceeds what an organization member may see. A repository not selected for a working installation (a 422 on the mint) answers at once with a Change repos hint, without a reconcile. A 401, 403 or 404 reconciles the user's installations and retries once, and only if the owner now resolves to a different installation. An owner with no link costs one installation list, so a newly approved organization is found on read, but nothing is recounted or saved unless that list contains the owner. A broken GitHub connection (reconnect needed, a grant revoked on GitHub, GitHub unavailable) never falls back to the deployment token. A suspended installation and a renamed repository are named as the reason, and don't fall back either. An installation the user disconnected in Organic, or one removed on GitHub, mints nothing and the read continues as if unconnected. If Organic's own store fails, for example before the migration is applied, the read goes on to step 3, which stays admin-gated.
2. **A legacy fine-grained token**, only for the repositories saved with it, until the user reconnects or 14 days pass. The row is deleted when that user's connection next loads; the sweep for everyone else is in [`docs/migrations/github_app_connections.sql`](migrations/github_app_connections.sql).
3. **The deployment allowlist** (`GITHUB_READ_TOKEN` / `GITHUB_READ_ALLOWLIST`), admins only when a token is set.

How the connection behaves when things overlap ([service](../lib/github/app/service.ts), [database functions](migrations/github_app_connections.sql)):

- **A disconnect is final.** Every save names the state it started from and is refused if that changed, on any server. A check, read, refresh or sign-in already running can't bring back what the user disconnected.
- **A disconnected account stays disconnected** through Reconnect, Add organization, Change repos, webhooks and a reinstall. Only its own Reconnect, or installing that account again from Organic, links it, and not if the user has disconnected an account since that click.
- **Connect, reconnect and disconnect are same-origin POSTs.** A link from another site changes nothing.
- **Two Organic users can share a GitHub account.** GitHub's grant covers both, so it is ended only when the last one leaves. A sign-in for that account waits for a running revoke and is saved only if its token still works.
- **"Revoked" means GitHub said so** (a 204). Otherwise the card says it isn't confirmed and links to GitHub's authorized apps.
- **Webhooks are hints.** They can be late or out of order, so a "revoked" notice is checked against the stored sign-in and "installed" only starts a reconcile. "Removed" and "suspended" apply at once.

Results carry `fetchedAt`, and pull requests carry `headSha`, so a claim can cite what it was read from.

#### `github_pr_status`

Checks (check runs and commit statuses), reviews and mergeability for one pull request, or for up to five open ones (`mine: true` filters to the connected GitHub username). `checks.verdict` is `passing` only when both check sources were read in full and at least one check exists; otherwise it is `failing`, `pending`, `none` or `unknown`. A token without access to checks yields `unknown`, never green. `reviews.summary` is not GitHub's branch-protection decision. Each extra pull request counts against the same external-fetch rate limit.

#### Who gets the GitHub tools

- **Arcadia** (including its orchestrator and queued turns): as before, any Arcadia turn.
- **Main chat**: any user who connected GitHub under Settings → Connectors and has at least one linked installation. The check reads only the database. Without a connection, the deployment path still needs GitHub read configured, an admin, and a saved GitHub username: that token is shared and can reach private repositories, so the self-declared username is an opt-in, not the permission boundary.
- **Subagent workers**: never.

- Implementation: [`createGithubReadTools`](../lib/llm/github-tools.ts) · gate: [`lib/github/access.ts`](../lib/github/access.ts) · decision: [`20261002-arcadia-github-read`](./architecture/decisions/20261002-arcadia-github-read.md)

### `make_mermaid_diagram`

Single **generator** call (plans + emits in one pass) with syntax validation and a bounded repair loop. The model publishes diagrams the UI renders from `mermaid` code blocks—process flows, architecture, relationships. Generation targets the renderer's strict, sanitized environment (no HTML labels, no `click`, quoted special-character labels). Server-side `mermaid.parse` validation **fails open** when the runtime can't validate (no DOM/DOMPurify), so the browser renderer is the final arbiter.

- Implementation: [`createMermaidDiagramTool`](../lib/llm/llm-tool-kit.ts) · prompts: [`lib/system-prompt/mermaid-diagram-prompt.ts`](../lib/system-prompt/mermaid-diagram-prompt.ts) · source utils: [`lib/mermaid/source.ts`](../lib/mermaid/source.ts) · server validation: [`lib/mermaid/validate.ts`](../lib/mermaid/validate.ts)

### `render_gen_ui`

Use the `choice` block for a question with two to six fixed options or confirmation before writing to another app. Main chat exposes this block through `render_gen_ui`. Arcadia exposes it alongside the display blocks. The selection becomes a normal user reply and a receipt in the saved thread. See the [choice interaction and lab](./design/gen-ui-choice.md).

Structured blocks as first-class UI, not markdown-only. Block types (Zod schemas in [`lib/schemas/gen-ui/`](../lib/schemas/gen-ui/)):

| Block type | Purpose |
|------------|---------|
| **choice** | One or more user selections from a fixed set of options |
| **answer-card** | Focused answer with optional metadata |
| **decision-matrix** | Compare options in a grid |
| **plan-timeline** | Phased plans with milestones |
| **audio-snippet** | Short audio-oriented payloads in-thread |
| **research-report** | Lyra's source synopses, takeaways and quoted evidence; constructed by `research_publish` from saved source/claim ids. |
| **code-diff** | A change to existing code. The model sends standard unified-diff text per file (plus optional title, summary, notes and line comments); the app parses it, counts lines, detects added/deleted/renamed files, folds long context and marks changed words. See [`lib/diff/`](../lib/diff/) and [`components/chat/gen-ui/diff/`](../components/chat/gen-ui/diff/). |
| **measure** | Rows on a shared numeric scale — share of a whole, estimate ranges, benchmark scores, or progress. Schema in [`lib/schemas/gen-ui/measure.ts`](../lib/schemas/gen-ui/measure.ts); view in [`components/chat/gen-ui/measure/`](../components/chat/gen-ui/measure/). |
| **profile-map** | Living Profile map: domains + nodes with tappable dependency chips (dependents derived). Schema in [`lib/schemas/gen-ui/profile-map.ts`](../lib/schemas/gen-ui/profile-map.ts); view in [`components/chat/gen-ui/profile-map/`](../components/chat/gen-ui/profile-map/). Host surfaces may pass `onEdit` / `onDelete`; Mem0 mapping is not wired yet. |
| **ergon-board** | Status board for personal todos and engineering tickets (shared `WorkItem` shape). Schema/view in [`lib/schemas/gen-ui/ergon.ts`](../lib/schemas/gen-ui/ergon.ts) and [`components/chat/gen-ui/ergon/`](../components/chat/gen-ui/ergon/). |
| **ergon-proposal** | Consent gate before writes. Host binds `apply`; preview without `apply` is read-only. |
| **state-diagram** | Named states and transitions (list UI; no layout engine). Schema in [`lib/schemas/gen-ui/state-diagram.ts`](../lib/schemas/gen-ui/state-diagram.ts); view in [`components/chat/gen-ui/blocks/StateDiagram.tsx`](../components/chat/gen-ui/blocks/StateDiagram.tsx). |
| **prompt-field** | Editable draft prompt with suggestion chips that toggle instruction paragraphs (click again to remove). Host may bind `onUse`. Schema/view: [`prompt-field.ts`](../lib/schemas/gen-ui/prompt-field.ts), [`PromptField.tsx`](../components/chat/gen-ui/blocks/PromptField.tsx). |
| **progress-track** | One continuous progress bar with milestone markers. Prefer **measure** when comparing ≥2 items. Schema/view: [`progress-track.ts`](../lib/schemas/gen-ui/progress-track.ts), [`ProgressTrack.tsx`](../components/chat/gen-ui/blocks/ProgressTrack.tsx). |
| **context-switchboard** | Toggle which memories, files, and assumptions shaped an answer. Host may bind `onRerun`; toggling deletes nothing. Schema/view: [`context-switchboard.ts`](../lib/schemas/gen-ui/context-switchboard.ts), [`ContextSwitchboard.tsx`](../components/chat/gen-ui/blocks/ContextSwitchboard.tsx). |
| **ripple-preview** | Stage a change, review cascading effects, apply only approved ripples. Host binds `onApply(approvedIds)`; without it the card is preview-only. Schema/view: [`ripple-preview.ts`](../lib/schemas/gen-ui/ripple-preview.ts), [`RipplePreview.tsx`](../components/chat/gen-ui/blocks/RipplePreview.tsx). |
| **hyp-graph** | Mini interactive causal / hypothesis graph (nodes + directed edges, optional edge confidence). Node tone is `accent`\|`action`\|`muted` (no freeform colors). Schema/view: [`hyp-graph.ts`](../lib/schemas/gen-ui/hyp-graph.ts), [`HypGraph.tsx`](../components/chat/gen-ui/blocks/HypGraph.tsx). Heavy LLM→graph parse can run in an agent sandbox later. |
| **audit-line** | Timeline / audit log of an iteration (`time`, `actor`, `action`, `summary`). Schema/view: [`audit-line.ts`](../lib/schemas/gen-ui/audit-line.ts), [`AuditLine.tsx`](../components/chat/gen-ui/blocks/AuditLine.tsx). |
| **preview-blob** | Low-cost graphic preview (`previewURL`, optional `svgURL` / `prompt` / `costEstimate`). https URLs only; no inline SVG. Host may bind `onCommit` for a full-fidelity / sandbox render. Schema/view: [`preview-blob.ts`](../lib/schemas/gen-ui/preview-blob.ts), [`PreviewBlob.tsx`](../components/chat/gen-ui/blocks/PreviewBlob.tsx). |

#### Read-only composition pilot

Set the server flag `GEN_UI_COMPOSITION_PILOT=true` to offer the version 1 `composition` payload
through `render_gen_ui` in Arcadia. It uses the same per-turn call limit. The agent supplies a title,
ordered nodes, and a plain-text fallback. It can combine headings, text, lists with optional work
status, numeric scales, source links, and one level of disclosure. Each node has a bounded shape.
The whole composition is capped at 24 nodes and 12,000 UTF-8 bytes.

Use Markdown for prose. Compose when several kinds of structured content belong in one result.
Put the primary result at the top level and place supporting material in disclosures. Chat renders
the saved payload with Organic components, opens disclosures by default in Full, and folds them
on phones. The Gen UI Lab's **Read-only compositions** entry demonstrates both densities.
The schema rejects invalid ranges, unexpected fields and non-HTTPS source links. The renderer
recovers the supplied fallback text when validation fails. Clearing the flag disables generation
and still allows saved compositions to render and copy as Markdown.

Display blocks are also available in the **Delphi** memory-ingest chamber (stricter guidance: one compact block, reserved for hard-commit drafts, session recaps, or genuine filing choices; rendered in the delivery slot beneath the assistant caption).

- Implementation: [`createRenderGenUiTool`](../lib/llm/gen-ui-tool.ts) · prompt hints: [`lib/system-prompt/gen-ui.ts`](../lib/system-prompt/gen-ui.ts) (`GEN_UI_TOOL_INSTRUCTIONS`, `DELPHI_GEN_UI_TOOL_INSTRUCTIONS`)

### `kanban_board` (Ergon chat style)

When `chatStyle === "ergon"`, the model drives a **live** kanban board over a transient `data-kanban` stream channel: initiate, upsert items, move, remove, show filtered views. Multiple tool calls per turn are normal (init → hydrate → show)—a puppet UI backed by client state, not a one-shot card. Saved views render with the **Presence** living board (quiet cards, folding lanes, orb + sparks while a tool call is in flight).

- Implementation: [`createKanbanBoardTool`](../lib/llm/kanban-tool.ts) · [`lib/schemas/kanban`](../lib/schemas/kanban) · UI [`components/chat/kanban/KanbanView.tsx`](../components/chat/kanban/KanbanView.tsx)
- Public scripted demo (zero live API): [`/showcase/ergon`](https://organic.coalescencelabs.app/showcase/ergon)

### Connected Ergon engineering tickets (`ergon_*` ticket tools)

An optional connection to a separate Ergon engineering workspace adds `ergon_list_issues`,
`ergon_get_issue`, `ergon_save_issue`, `ergon_save_comment`, `ergon_list_projects`,
`ergon_list_issue_statuses`, and `ergon_list_issue_labels` to main chat. Connect with
**per-user MCP OAuth** in Settings → Connectors (`Connect with Ergon`; AuthKit / WorkOS Connect
PKCE). Access and refresh tokens are stored encrypted and server-side only, in a durable
per-user table. Tools call Ergon over MCP (`callErgonTool` / `@ai-sdk/mcp`) as that user when the
connection includes Organic `write` scope. There is no shared or deployment-wide Ergon
credential, and pasting a token is not supported (`PUT` returns 405). Other users cannot select
another profile through tool arguments. The personal todo tool
remains independent. Operational notes: [`docs/ergon/README.md`](./ergon/README.md).
Implementation: [`ergon-ticket-tools.ts`](../lib/llm/ergon-ticket-tools.ts) ·
[`ergon-mcp-client.ts`](../lib/llm/ergon-mcp-client.ts) ·
[`ergonConfigForUser`](../lib/llm/ergon-config.ts).

### `show_composer_lesson` (composer lessons on request)

Main chat and Arcadia only. When the user asks how to use the composer (sending vs a new line, the search and memory toggles, `/btw`, attaching a thread), Aion calls it with one lesson id. It returns `{ kind: "composer-lesson", lessonId }`, rendered by [`ComposerLessonCard`](../components/onboarding/lessons/composer-lesson-card.tsx): the lesson's title, one line and **Show me**. The lesson runs only when Show me is pressed, so a re-rendered thread never replays it; where it can't run (another surface, a touch device) the card says why. Adds about 150–300 prompt tokens per turn. See [Composer lessons](./design/composer-onboarding.md).

- Implementation: [`createShowComposerLessonTool`](../lib/llm/composer-lesson-tool.ts) · schema [`lib/schemas/composer-lessons.ts`](../lib/schemas/composer-lessons.ts)

### `manage_tasks` (durable Ergon todos)

Always available in the main chat. Lets Aion manage the user's **durable** todo list (the `/ergon` page) via the Supabase data layer (RLS-scoped): `CREATE_TASKS`, `UPDATE_TASK`, `COMPLETE_TASK`, `LIST_TASKS`. Categories are passed by name (resolve-or-create). Returns a compact `{ kind: "ergon-tasks", action, tasks }` payload rendered by [`ErgonTaskResult`](../components/ergon/ErgonTaskResult.tsx) with a link to `/ergon`. Distinct from `kanban_board`: that is a client-side puppet board; `manage_tasks` writes through to the database.

- Implementation: [`createManageTasksTool`](../lib/llm/ergon-tasks-tool.ts) · executor [`executeManageTasks`](../lib/llm/ergon-tasks-execute.ts) · schema [`lib/schemas/ergon-tasks.ts`](../lib/schemas/ergon-tasks.ts) · prompt hints [`lib/system-prompt/ergon.ts`](../lib/system-prompt/ergon.ts)

### `mise_plan` + `fetch_recipe` (Remy meal planning)

Branded **Remy**, this is event meal planning: the model builds a durable plan for a gathering — an event header, a prep **timeline** (reusing the gen-UI `plan-timeline`), recipe cards, and a have/need shopping/ingredient tracker. Like Ergon, `mise_plan` is a puppet driven over a transient `data-mise` channel (INITIATE_PLAN → SET_TIMELINE → UPSERT_RECIPES/UPSERT_INGREDIENTS → SHOW_VIEW), but every command is **also persisted to Supabase** (`mise_events` / `mise_recipes` / `mise_ingredients`), so the plan survives reloads and syncs across devices. The persisted views re-render with the same gen-UI block components (`recipe-card`, `shopping-list`, `plan-timeline`). `fetch_recipe` imports a recipe from a shared URL via schema.org JSON-LD.

Always on in the **Remy** route (`/api/ai/remy`); in Arcadia it's the **Remy** chat style (`chatStyle === "remy"`).

- Implementation: [`createMisePlanTool` / `createFetchRecipeTool`](../lib/llm/mise-tool.ts) · [`lib/schemas/mise`](../lib/schemas/mise/) · [`data/supabase/mise.ts`](../data/supabase/mise.ts) · store [`lib/mise/store.ts`](../lib/mise/store.ts)
- Requires the migration [`docs/migrations/mise_tables.sql`](./migrations/mise_tables.sql) applied and `lib/supabase/types.ts` regenerated.

### `prep_plan` (durable weekly meal prep)

Always on in the **Remy** route (`/api/ai/remy`) next to `mise_plan`. Writes through to `prep_*` tables (library, week placements, leftover pointers, shopping have/need) the same way Ergon `manage_tasks` writes todos — the `/remy` dashboard reads those tables. Not a `data-mise` puppet. Commands: `UPSERT_RECIPE`, `PLACE_MEAL`, `SET_LEFTOVER`, `CLEAR_SLOT`, `SET_INGREDIENT_STATUS`, `LIST_WEEK`, `LIST_LIBRARY`. After `fetch_recipe`, Remy should `UPSERT_RECIPE` so the card lands in the library.

- Implementation: [`createPrepPlanTool`](../lib/llm/prep-plan-tool.ts) · executor [`executePrepPlan`](../lib/llm/prep-plan-execute.ts) · schema [`lib/schemas/prep/plan-tool.ts`](../lib/schemas/prep/plan-tool.ts) · prompt [`lib/system-prompt/prep.ts`](../lib/system-prompt/prep.ts) · data [`data/supabase/prep.ts`](../data/supabase/prep.ts)
- Dock: [`RemyChatDock`](../components/remy/RemyChatDock.tsx) resumes a `remy_planner` thread; ADR [`docs/remy/decisions/20260814-prep-plan-write-through.md`](./remy/decisions/20260814-prep-plan-write-through.md)

### `manage_tasks` (durable Ergon todos)

Always available in the main chat. Lets Aion manage the user's **durable** todo list (the `/ergon` page) via the Supabase data layer (RLS-scoped): `CREATE_TASKS`, `UPDATE_TASK`, `COMPLETE_TASK`, `LIST_TASKS`. Categories are passed by name (resolve-or-create). Returns a compact `{ kind: "ergon-tasks", action, tasks }` payload rendered by [`ErgonTaskResult`](../components/ergon/ErgonTaskResult.tsx) with a link to `/ergon`. Distinct from `kanban_board`: that is a client-side puppet board; `manage_tasks` writes through to the database.

- Implementation: [`createManageTasksTool`](../lib/llm/ergon-tasks-tool.ts) · executor [`executeManageTasks`](../lib/llm/ergon-tasks-execute.ts) · schema [`lib/schemas/ergon-tasks.ts`](../lib/schemas/ergon-tasks.ts) · prompt hints [`lib/system-prompt/ergon.ts`](../lib/system-prompt/ergon.ts)

### `mise_plan` + `fetch_recipe` (Remy meal planning)

Branded **Remy**, this is event meal planning: the model builds a durable plan for a gathering — an event header, a prep **timeline** (reusing the gen-UI `plan-timeline`), recipe cards, and a have/need shopping/ingredient tracker. Like Ergon, `mise_plan` is a puppet driven over a transient `data-mise` channel (INITIATE_PLAN → SET_TIMELINE → UPSERT_RECIPES/UPSERT_INGREDIENTS → SHOW_VIEW), but every command is **also persisted to Supabase** (`mise_events` / `mise_recipes` / `mise_ingredients`), so the plan survives reloads and syncs across devices. The persisted views re-render with the same gen-UI block components (`recipe-card`, `shopping-list`, `plan-timeline`). `fetch_recipe` imports a recipe from a shared URL via schema.org JSON-LD.

Always on in the **Remy** route (`/api/ai/remy`); in Arcadia it's the **Remy** chat style (`chatStyle === "remy"`).

- Implementation: [`createMisePlanTool` / `createFetchRecipeTool`](../lib/llm/mise-tool.ts) · [`lib/schemas/mise`](../lib/schemas/mise/) · [`data/supabase/mise.ts`](../data/supabase/mise.ts) · store [`lib/mise/store.ts`](../lib/mise/store.ts)
- Requires the migration [`docs/migrations/mise_tables.sql`](./migrations/mise_tables.sql) applied and `lib/supabase/types.ts` regenerated.

---

## Rabbit hole toolset

*Gives an agent the user's rabbit hole library: browse it, read it at a chosen depth, and grow it.* Registered for **Arcadia** and for the **rabbit hole drawer** agent. The toolset has two categories, and a caller takes whichever it needs — a future surface could take read-only or create-only.

**Read**

| Tool | Returns |
|------|---------|
| `list_rabbit_holes` | The user's sessions, newest first: id, title, description, dates, node count, link. |
| `search_rabbit_holes` | Keyword search over session titles/questions and node titles, questions, key takeaways and summaries (never article bodies), ranked, with the nodes that matched. |
| `get_rabbit_hole` | One session by id at a `detail` level (below). |
| `get_rabbit_hole_node` | One node by id at a `detail` level. Use `view: "summary"` for the stored summary and takeaways, or `view: "sources"` for source links and excerpts. Pass `sourceId` with the sources view to select one source. |
| `get_rabbit_hole_node_section` | One article section by `sectionId` or `sectionIndex` from the node's outline. Returns text and inline source links. |

`high_level` includes the session's root question and parent-linked map with short branch orientation. On a node it returns the article outline. `overview` includes key takeaways. `detailed` includes full article text, sources and branch suggestions.

Maps, summaries and source-only reads omit article bodies. An outline or section reads the selected node's HTML. Section source links come from the article's inline links. A captured passage is attached when a linked blockquote matches an excerpt stored for that source. A link without a matched excerpt provides a destination for inspection. Chat shows the full section and those passages in the section read's disclosure.

**Create**

| Tool | Does |
|------|------|
| `create_rabbit_hole` | Starts a new session with one generating root node. |
| `create_rabbit_hole_node` | Adds one generating node to an existing session. `parentNodeId` is validated against the session; omit it to attach under the root (the drawer uses the active node). |

Both return immediately with a link while the article generates in the background.

**Approval lives with the agent, not the tool** (locked 2026-10-27). The create tools never ask the user anything. The calling agent's instructions say an explicit request ("create this as a rabbit hole") is approval, and that an agent proposing one on its own waits for a yes. Arcadia is also told to search first and extend a matching session instead of starting a disjoint one.

What the tools do enforce, whoever calls them:

- **Ownership.** Every session id the model supplies is checked against the signed-in user; a foreign id and a missing id get the same "not found".
- **Spend gates.** The same node rate limit and weekly plan budget as `POST /api/rabbitholes/[sessionId]/generate`.
- **One creation per assistant turn**, and no new node while another is generating in that session (a flag older than 10 minutes is treated as abandoned).
- **Response size.** Temporary development cap of ~150k tokens (chars ÷ 4) per read call, applied in the tool wrappers rather than the shaping functions. Over the cap, the call is refused with advice to read narrower.

Provisional: default parent when none is given; the 10-minute staleness window; one creation per turn.

Limits today: search is keyword-only, and the caller must pick (or default) the parent for a new node.

The rabbit hole drawer keeps its older `generate_rabbit_hole_node` (branch from the node being viewed) alongside these.

- Implementation: [`lib/llm/rabbit-hole-toolset/`](../lib/llm/rabbit-hole-toolset/) · wired in [`compile-chat-tools.ts`](../lib/llm/compile-chat-tools.ts)

---

## Connected-app tools (hard-set tool policy)

These are registered only when a hard-set subagent's tool policy forces them on, in its shell, its
queued sends and its dispatched worker runs. They are never composer toggles. Chronos remains
owner-gated via env. Mira uses the user's Ergon MCP OAuth connection. Her toolkit combines the
agent tools available with `agents` scope and ticket tools available with `read` or `write` scope.

A dispatched worker run also needs the dispatch's `access` to change anything; the default is
read-only. See [Read-only by default](aion/subagent-context.md#read-only-by-default).

### `chronos_list_repos` + `chronos_git` (Reed, `tools.chronos`)

Read-only git over the owner's local repositories, through Chronos's MCP endpoint (Streamable HTTP,
via `@ai-sdk/mcp`). Each call opens one short-lived MCP session. Chronos runs an exact-token
allowlist of subcommands and flags with no shell, so `branch` and `tag` only list and commands that
print file contents are off unless Chronos enables them. Results carry HEAD's SHA and branch, the
exit code and a truncation flag. Configure `CHRONOS_MCP_URL`, `CHRONOS_MCP_TOKEN` and
`CHRONOS_OWNER_PROFILE_ID`. A deployed Organic cannot reach `localhost`, so it needs a tunnel.

- Implementation: [`createChronosTools`](../lib/llm/chronos-mcp-tools.ts)

### `ergon_*` agent tools (Mira, `tools.ergon`)

Mira owns Ergon docs / agent-run representation (`tools.ergon`) — there is no second hard-set
agent for that surface. Through Ergon MCP (same OAuth session as ticket tools) she can
list/search vault docs, read a doc (content capped at 12,000 characters, clauses complete),
resolve clauses, list open questions, read issue briefs, hooks and agent runs, and start an
agent run. She uses the user's own MCP OAuth connection with `agents` scope. Starts are never
retried automatically. Stage reaches the same
toolbelt by assigning Mira as a Stage subagent (`agentId: "agent-planner"`); the central Stage
agent never mounts these tools itself
([decision](./stage/decisions/20261120-stage-mira-ergon.md)).

- Implementation: [`createErgonAgentTools`](../lib/llm/ergon-agent-tools.ts) ·
  [`ergon-mcp-client.ts`](../lib/llm/ergon-mcp-client.ts) ·
  [`ergonConfigForUser`](../lib/llm/ergon-config.ts) ·
  Stage wiring: [`lib/stage/subagents.ts`](../lib/stage/subagents.ts)

### `ergon_*` ticket tools (main chat and Mira)

Main chat and Mira can create or update tickets and add comments with Organic `write` scope.
With a read-only connection, Mira can list projects, search tickets, read full ticket details,
look up statuses and labels, list reminders and resume from a checkpoint.

#### Reminders

`ergon_set_reminder`, `ergon_list_reminders` and `ergon_cancel_reminder` wrap Ergon's ticket
reminders. A ticket is required. The model passes the user's local wall time (or `inMinutes`); the
server converts it with the browser's time zone, rejects past and nonexistent times, and reports
the reminder id and absolute time Ergon returned. When the zone is unknown the model has to ask.

A due reminder becomes an Ergon inbox item (and email if Ergon is set up for it). **It does not wake
a chat thread**: Organic receives no callback from Ergon. A later turn sees it through
`ergon_list_reminders` or `ergon_resume_checkpoint`. An Ergon workspace without reminder tools
returns `unsupported`.

#### Checkpoints

`ergon_save_checkpoint` writes a comment in a fixed shape (goal, done, in progress, next, blockers,
links), at most 2,000 characters, and refuses text that looks like a credential.
`ergon_resume_checkpoint` returns the latest one, the comments added after it and the ticket's
reminders, so another model can continue without redoing finished steps. The ticket is the only
store. Messages sent while a thread is out of budget are not copied to the ticket.

- Implementation: [`createErgonTicketTools`](../lib/llm/ergon-ticket-tools.ts) ·
  [`ergonConfigForUser`](../lib/llm/ergon-config.ts)

---

## Delphi experience

Delphi uses a dedicated tool set for intentional memory curation ([`createDelphiMemoryTools`](../lib/llm/delphi-memory-tools.ts)):

| Tool | Role |
|------|------|
| `search_memories` | Corpus search (Delphi-specific description when enabled) |
| `propose_memory` | Validate and echo a candidate; does not write to Mem0 |
| `commit_memory` | Hard commit after user confirmation |

Deferred (not registered until persistence ships): `link_memories`, `flag_for_followup`, `flag_for_review` — see [`createDelphiDeferredMemoryTools`](../lib/llm/delphi-memory-tools.ts).

---

## Strata

| Experience | Tools |
|------------|--------|
| **Main chat and Arcadia** | `search_strata_pages`, `read_strata_page`, `create_strata_page`, `append_strata_block`, `update_strata_block` |
| **strata_hub** | `navigate_to_strata_page` (UUID or title fragment), `search_strata_pages` |
| **strata_page** + `useKnowledgeSearch` | Knowledge-graph tools from [`strata-knowledge-graph-tools.ts`](../lib/llm/strata-knowledge-graph-tools.ts) — experimental; stubs may return placeholder data |

Hub tools: [`createStrataHubAssistantTools`](../lib/llm/strata-assistant-tools.ts). Prototype UI: [`app/sandbox/prototypes/strata/`](../app/sandbox/prototypes/strata/).

The [chat toolset](../lib/llm/strata-toolset/index.ts) works with synced pages. A block is a
named source in `raw_text.content_json.textSources`. A source can hold plain `body` text or
four editable note parts for `essence`, `deployedUrl`, `buildPrompt` and `knownIssues`.
An empty URL is valid. Use `buildPromptFromMessage` to copy the text between one pair of
`<build_prompt>` and `</build_prompt>` tags in the current user message. The original note
parts preserve whitespace that the editor's generated Markdown trims.

Search returns page and block IDs. Pass `nextCursor` as `cursor` for another batch.
Read the current revision before appending or patching a block. Send only the changed fields.
Conflict means reread and reconcile. Creates and appends default to one entry per title.
Callers that need distinct equal titles can supply a stable `idempotencyKey` per operation.
The existing Redis store holds a creation fingerprint and page ID. An unresolved creation
stays pending so a lost response cannot trigger another insert.

An explicit request authorizes that edit. To allow continuing updates, the user sends
`/strata allow <exact title or page ID>` alone in chat. Use `/strata revoke <exact title or page ID>`
to withdraw it. The server binds the grant to the owner and page ID. Neither a model nor
stored content can set it. Subagent assignments default to read-only and need explicit write
access. The tools never delete a page or source.

---

## Export prompts (not a model tool)

Export is a **user/UI** feature, not part of `compileChatTools`, but it pairs well with the chat story: one-click packaging of the thread into provider-specific prompts (ChatGPT, Claude, Cursor, and others).

- API: [`POST /api/ai/export-prompt`](../app/api/ai/export-prompt/route.ts)
- Handler: [`lib/export/handle-export-prompt-post.ts`](../lib/export/handle-export-prompt-post.ts)
- Docs: [Export prompt presets](./export-prompt-presets.md) · [blog](https://organic.coalescencelabs.app/blog/export-prompt-presets)

---

## Experience summary

| Experience | Typical tools |
|------------|----------------|
| **Main chat** | Strata pages and sources, memory, web and history per settings, Ergon tickets, reminders and checkpoints when connected, GitHub read when [gated in](#who-gets-the-github-tools) |
| **Arcadia** | + Mermaid, Gen UI, GitHub read, rabbit hole toolset; + kanban when Ergon style; + meal planning when Remy style |
| **Rabbit hole drawer** | Session graph tools (`navigate_rabbit_hole_node`, `generate_rabbit_hole_node`, `search_rabbit_hole_context`), the rabbit hole toolset, read-only memory, subagent mesh |
| **Remy** (`/api/ai/remy`) | Culinary persona + Mem0; `mise_plan` + `prep_plan` + `fetch_recipe` always on |
| **Delphi** | Memory search + propose/commit/link/flag workflow |
| **Strata hub** | Navigate + search Strata pages |
| **Strata page** | Optional KG stubs when knowledge search is on |

---

## Related reading

- [Context building](./architecture/context-building.md) — last-N, summaries, memory injection before `streamText`
- [Thread & session architecture](./thread-session-architecture.md) — persistence and encryption
- [Arcadia](./arcadia.md) — sandbox experience
- [Chat LLM transparency](./chat-llm-transparency.md) — how tool activity appears in the UI
- [Chat message flow (blog)](https://organic.coalescencelabs.app/blog/chat-message-flow)
- [End-to-end encryption](./e2ee.md)
