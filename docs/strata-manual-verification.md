# Strata verification

Use synthetic pages and test profiles. Generation, web search and narration can incur provider charges.

## Library and editor

1. Open `/sandbox/prototypes/strata` with prototype access. Confirm the library reads as a workspace (create + search first, no hero wave or gold row squiggles), text stays clear in light and dark, and dates align. At 320 px wide, the count and options button share a line and search spans the row below without truncating its placeholder. Create a page, rename it, search by part of the title and switch the sort order from the options menu. With at least one untitled page, the same menu offers “Name N untitled pages” and asks before naming. Opening the library should not request title generation or a chat thread.
2. Add a note, a second note and a small Markdown file. Paste text into a note. Reorder a source and cancel a removal. Switch to Settings and back. The selected note and edits should survive.
3. Save with Command or Control + S. Refresh, then compare the source order, text, blocks and instructions. Check another page for isolation.
4. Simulate a failed save. Check the status, restore connectivity and retry. Verify the latest edit after refresh. Pause sync in Settings and confirm that edits stay on the device. Resume and verify the cloud copy.
5. At a phone width, open the source list, select a note, open the assistant and close it with Escape. Check focus returns to the opener. On desktop, check the docked assistant and the keyboard shortcut.
6. In **Web**, search and choose a result title. A preview opens under that result while the query and list stay. Close it with its button or Escape and check focus returns to the title. Try a site that refuses framing (for example `https://github.com`): it should explain that it can’t be previewed and offer **Open original**. Opening and closing previews should add no source. **Add to sources** works with a preview open or closed: the source is saved at once and opens, then extracts the page’s text the way **Link** does. If the page can’t be read, the source stays as **Link only** or an excerpt, says why and offers **Try again**. Opening another source or view meanwhile doesn’t stop it, so several results can be added in a row. Leaving the page does, and the source then offers **Extract text**. An article too long for the page is cut, and the source says where. Adding the same page twice opens the saved source. Opening an older link-only source offers **Extract text** but fetches nothing by itself. A long title should wrap in full.
7. In **Link**, preview an article. The card shows the site, an editable title, the extraction state with a word count, and an excerpt that appears word for word in **Read full text**. The excerpt is picked by `lib/strata/link-excerpt.ts` with no model call. **View page** opens the same preview as a search result. Nothing is saved until **Add to sources**. Try a page with no readable text: it should say so, offer the original and have nothing to add.
8. After adding, the source reads as **Web page** with its hostname, and the Note/Web/Link/Files/Paste chooser is gone. **New source** opens an empty source with the chooser back. Type in it: the chooser becomes a **Note** label without moving the text or the caret. Open an older page and check that its sources read as the type they were saved with.
9. In **Refined** and then **Synthesis**, choose **Add sources**, with and without existing content. The page switches to **Sources** with no dialog, an empty source is open and focus is on its type chooser. Nothing is added until you write or import. Paste a passage without adding it, visit **Refined** and choose **Add sources**: the passage is still there.
10. In a note, type `## Plan`, a list, `**bold**`, a link and a fenced code block. Each should format as you type; `/` opens the formatting menu. Choose **Markdown source**, check the text, and switch back. Save, refresh and compare. Then paste a table: the note should show its source, say that the formatted view can’t keep tables, and lose nothing after a refresh. In a code block, press Escape then Tab to leave it.

## Generation and listening

1. Add a note such as “At sunrise the sheltered pool measured 14 degrees and the exposed pool measured 12. Repeat the survey at noon.” Generate a draft and synthesis. Check Compare, copy and Markdown download.
2. Edit a source. Choose **Update** then **Refine only**. Check the previous synthesis is intact. Choose **Replace draft and synthesis** to update both. Stop a later request and confirm the existing content survives.
3. Change a note during generation. Verify the newer text remains in Sources. A failed generation should leave both previous outputs available.
4. In Synthesis, open **Listen**. Try a summary and a reading. Check playback, transcript, cancellation and reopening a saved recording. For a long reading, request a later part and check that earlier parts can be reused.

## Usage and costs

1. With an administrator profile, open `/admin/usage`. Compare application totals, the Strata filter and a model filter for the same UTC window. Check daily values and keyboard navigation.
2. Choose **By user**, open a test profile and verify that its ledger and report refer to the same profile. Compare gross charges to the model events before adjustments. Check the empty state, retry and stale responses.
3. With a non-admin profile, verify that the report is inaccessible and `/api/admin/token-analytics?scope=app` and profile queries return 403. An application aggregate response must contain no profile identifiers.
