# Strata

Strata turns a page of ordered notes, text files, pasted excerpts and web material into a refined draft and a synthesis. The library is at `/sandbox/prototypes/strata`. A page lives at `/sandbox/prototypes/strata/[slug]`.

## Workspace

- The library is an editorial workspace: the heading and create field sit above a compact page list, with no explanatory blurb. On narrow screens the page count and the options menu share one line and search takes the full width below; from `@3xl` they share one line. The options menu holds the sort order and “Name N untitled pages”, which confirms before any model call. Rows are plain links: a title glyph or device mark (list metadata has no source-type field), aligned dates, and Lumen hover/focus without fill highlights. Strata uses no sparkle icons; model actions such as Generate are text-only. Contour ink is not used on the library. Search covers the full list; the first render shows at most 32 results. Page links skip prefetching.
- The editor keeps the original five section keys. **Sources** writes `raw_text`, **Refined** reads `refined_text`, **Synthesis** reads `elaborated` and **Settings** edits `design_instructions` and `ai_instructions`. **Compare** shows the sources alongside the draft, or above it on small screens.
- [The shell](./_components/StrataShell.tsx) keeps the selected source, and the text of an unfinished import, while changing views. **Add sources** in Refined and Synthesis switches to Sources in place, opens an empty source and focuses its type chooser; it never opens a dialog. [Source edits](../../../../lib/strata/editor-sources.ts) update the ordered sources, editable blocks and Markdown corpus together. The corpus limit includes source headers.
- A search result is saved as soon as it is added, then [its text is extracted](./_components/strata-shell/usePageTextExtraction.ts) with the same request a Link import uses, even if you open another source or view. Until that succeeds it reads as **Link only** or an excerpt, and a page of links alone isn’t offered for a draft. Extraction never discards text already in the source.
- Notes are edited with the [shared Markdown field](../../../../components/shared/markdown-editor/README.md), the same core as CoreInput. Blocks still store plain Markdown strings; text the formatted view cannot keep opens as source.
- The hub and page assistants open on demand. [The server action](./actions.ts) resolves the current profile, checks page ownership for a page assistant and opens its deterministic thread. The panel docks on wide screens and opens in a dialog on narrow ones.

## Saving and recovery

[The save queue](../../../../lib/strata/save-queue.ts) serializes device and cloud writes independently. After editing stops, the editor attempts a device backup after half a second and a cloud save after two seconds. Command or Control + S flushes pending changes. A slow request can acknowledge only the snapshot it wrote.

[The storage adapter](../../../../data/supabase/strata.ts) uses the request-bound Supabase client and the policies in [the Strata migration](../../../../docs/migrations/strata_pages_sections.sql). Changed sections share one upsert. Renames are separate. [Large saves](../../../../lib/strata/save-payload.ts) use gzip when available and beneficial. The server checks the authenticated profile and bounds the decoded payload before validating the changes.

Device-only editing pauses cloud writes. Resuming uploads the device edits. A different device backup on a synced page prompts a choice at open. This does not provide live merging between tabs. Section text uses the existing encryption helpers. Page titles and section JSON, including source and block data, are not separately encrypted. Device-only storage still allows explicit generation and speech requests. Web imports and the assistant need sync.

## Generation and playback

[The generation route](../../../api/prototypes/strata/route.ts) uses the submitted snapshot or an owned page. A single budgeted structured request returns a title and draft, plus a synthesis when needed. Long inputs request a condensed draft. The editor retains source edits made while the request was running. **Refine only** preserves an existing synthesis. Replacing the synthesis invalidates its old narration.

The reader copies or downloads Markdown. **Listen** supports a short summary or a reading. Long readings split into separately requested parts. The player reuses matching saved audio. Small recordings can travel with a page. Larger ones use the existing device audio cache, keyed by owner, page, content, voice, mode and part.

## Measurement

Administrators can open `/admin/usage` and filter by **Strata**. The report reads the existing model ledger. [The reporting migration](../../../../docs/migrations/strata_usage_analytics.sql) follows [the token analytics migration](../../../../docs/migrations/admin_token_analytics.sql). Its aggregate functions are restricted to the service role. A bounded fallback handles small windows during rollout.

Gross USD includes recorded Gateway charges or model pricing estimates, before ledger adjustments. Standalone speech provider and web search fees are outside this ledger. The reporting queries do not read document contents.

[Manual verification](../../../../docs/strata-manual-verification.md) covers the workspace and usage report.
