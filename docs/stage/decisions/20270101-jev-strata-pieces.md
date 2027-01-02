# Strata references on Jev Stage

**Accepted** · 2027-01-01

## Context

The editor already owns document revisions, saves and draft recovery. Copying a whole
page into a generated block would duplicate its text and leave a stale second copy.

## Decision

A successful Strata tool call supplies a page ID and revision. Jev uses the verified result
to create or update one piece per page. Approval replay uses the result of the approved
call. A preparation read has no display effect. An explicit `read_strata_page` request
uses `showOnStage` to select the editor or a reader. For a single notepad the reader
uses `raw_text` and the saved source ID. An unknown or ambiguous ID fails closed.

The [Stage action](../../../app/sandbox/prototypes/jev-stage/strata-action.ts) resolves
the current widget under the signed-in profile, verifies the document owner and checks
the revision. A reader gets only the requested text and identifying metadata. Opening
the editor loads one document and reuses its save queue. An incoming revision that
conflicts with local work requires an explicit choice.

The Gen UI library renders temporary examples. The model tool schema excludes private
references, and shared views use neutral fallback text. Stage can change a piece’s
placement without replacing its reference. See the [placement rules](../../../lib/jev-stage/strata-piece.ts)
and [tool integration tests](../../../tests/integration/jev-stage-strata.test.ts).
