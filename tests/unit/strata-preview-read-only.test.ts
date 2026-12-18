import { afterEach, expect, spyOn, test } from "bun:test";

import {
  createAndOpenStrataPageAction,
  createStrataPageWithRawTextAction,
  openStrataAssistantAction,
  saveStrataChangesAction,
} from "@/app/sandbox/prototypes/strata/actions";
import { createStrataPage, renameStrataPage, upsertStrataSection } from "@/data/supabase/strata";
import {
  appendStrataNoteUpdate,
  deleteStrataNoteUpdates,
  upsertStrataNoteSnapshot,
} from "@/data/supabase/strata-notepad";
import {
  isPausedStrataApiRequest,
  STRATA_PREVIEW_READ_ONLY_MESSAGE,
} from "@/lib/strata/preview-read-only";
import * as backend from "@/lib/supabase/server";

const guard = process.env.STRATA_READ_ONLY;
const deployment = process.env.ORGANIC_DEPLOYMENT;
const pageId = "00000000-0000-4000-8000-000000000001";

afterEach(() => {
  if (guard === undefined) delete process.env.STRATA_READ_ONLY;
  else process.env.STRATA_READ_ONLY = guard;
  if (deployment === undefined) delete process.env.ORGANIC_DEPLOYMENT;
  else process.env.ORGANIC_DEPLOYMENT = deployment;
});

test("only the managed preview pauses Strata API mutations", () => {
  process.env.ORGANIC_DEPLOYMENT = "aetherion";
  process.env.STRATA_READ_ONLY = "1";
  expect(isPausedStrataApiRequest("POST", "/api/prototypes/strata")).toBe(true);
  expect(isPausedStrataApiRequest("POST", "/api/prototypes/strata/notes/yjs")).toBe(true);
  expect(isPausedStrataApiRequest("GET", "/api/prototypes/strata/notes/yjs")).toBe(false);
  expect(isPausedStrataApiRequest("POST", "/api/prototypes/jev-stage")).toBe(false);
  process.env.ORGANIC_DEPLOYMENT = "local";
  expect(isPausedStrataApiRequest("POST", "/api/prototypes/strata")).toBe(false);
});

test("legacy saves fail before payload decoding and direct writes never reach Supabase", async () => {
  process.env.ORGANIC_DEPLOYMENT = "aetherion";
  process.env.STRATA_READ_ONLY = "1";
  const db = spyOn(backend, "supabaseServer").mockImplementation(async () => {
    throw new Error("Unexpected database access");
  });
  const bytes = new Uint8Array([1]);

  try {
    expect(await createAndOpenStrataPageAction(new FormData())).toEqual({
      error: STRATA_PREVIEW_READ_ONLY_MESSAGE,
    });
    expect(await openStrataAssistantAction(pageId)).toBeNull();
    const writes = [
      () =>
        saveStrataChangesAction({
          pageId,
          sections: [{ key: "raw_text", content: "stale", contentJson: null }],
        }),
      () => saveStrataChangesAction(new Blob(["undecodable"])),
      () => createStrataPageWithRawTextAction("capture"),
      () => createStrataPage(),
      () => renameStrataPage(pageId, "rename"),
      () =>
        upsertStrataSection({
          pageId,
          ownerId: pageId,
          sectionKey: "raw_text",
          content: "replace",
        }),
      () => appendStrataNoteUpdate({ pageId, noteId: pageId, update: bytes, clientId: pageId }),
      () =>
        upsertStrataNoteSnapshot({
          pageId,
          noteId: pageId,
          snapshot: bytes,
          stateVector: bytes,
          version: 1,
        }),
      () => deleteStrataNoteUpdates(pageId, pageId, [pageId]),
    ];

    for (const write of writes)
      await expect(write()).rejects.toThrow(STRATA_PREVIEW_READ_ONLY_MESSAGE);
    expect(db).not.toHaveBeenCalled();
  } finally {
    db.mockRestore();
  }
});
