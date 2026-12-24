# Strata verification

Use synthetic pages and test profiles. Generation, web search and narration can incur provider charges.

## Library and editor

1. Open `/sandbox/prototypes/strata` with prototype access. Confirm the library reads as a workspace (create + search first, no hero wave or gold row squiggles), text stays clear in light and dark, and dates align. At 320 px wide, the count and options button share a line and search spans the row below without truncating its placeholder. Create a page, rename it, search by part of the title and switch the sort order from the options menu. With at least one untitled page, the same menu offers “Name N untitled pages” and asks before naming. Opening the library should not request title generation or a chat thread.
2. Add a note, a second note and a small Markdown file. Paste text into a note. Reorder a source and cancel a removal. Switch to Settings and back. The selected note and edits should survive.
   In Safari on a Mac and on iOS, open **Paste** in an empty source and check three routes: the keyboard shortcut (or the field’s own Paste menu) with no extra click; **Paste from clipboard**, then Safari’s own Paste button; and the same button, then dismissing Safari’s. Safari’s button can’t be skipped. Dismissing it should keep the text and say that nothing was pasted.
3. Save with Command or Control + S. Refresh, then compare the source order, text, blocks and instructions. Check another page for isolation.
4. Simulate a failed save. Check the status, restore connectivity and retry. Verify the latest edit after refresh. Pause sync in Settings and confirm that edits stay on the device. Resume and verify the cloud copy.
5. At a phone width, open the source list, select a note, open the assistant and close it with Escape. Check focus returns to the opener. On desktop, check the docked assistant and the keyboard shortcut.

## Generation and listening

1. Add a note such as “At sunrise the sheltered pool measured 14 degrees and the exposed pool measured 12. Repeat the survey at noon.” Generate a draft and synthesis. Check Compare, copy and Markdown download.
2. Edit a source. Choose **Update** then **Refine only**. Check the previous synthesis is intact. Choose **Replace draft and synthesis** to update both. Stop a later request and confirm the existing content survives.
3. Change a note during generation. Verify the newer text remains in Sources. A failed generation should leave both previous outputs available.
4. In Synthesis, open **Listen**. Try a summary and a reading. Check playback, transcript, cancellation and reopening a saved recording. For a long reading, request a later part and check that earlier parts can be reused.

## Usage and costs

1. With an administrator profile, open `/admin/usage`. Compare application totals, the Strata filter and a model filter for the same UTC window. Check daily values and keyboard navigation.
2. Choose **By user**, open a test profile and verify that its ledger and report refer to the same profile. Compare gross charges to the model events before adjustments. Check the empty state, retry and stale responses.
3. With a non-admin profile, verify that the report is inaccessible and `/api/admin/token-analytics?scope=app` and profile queries return 403. An application aggregate response must contain no profile identifiers.
