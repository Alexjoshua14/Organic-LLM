import { describe, expect, mock, test } from "bun:test";

import { buildStrataPageDefaults } from "@/lib/schemas/strata";
import {
  applyGeneration,
  draftNeedsRefresh,
  generationState,
  resolveEditorStart,
} from "@/lib/strata/editor-document";
import { createStrataSaveQueue } from "@/lib/strata/save-queue";

const initial = buildStrataPageDefaults("page", "Untitled Strata page", "owner");
initial.page.revision = 0;
function note(content: string) {
  return {
    ...initial,
    sections: {
      ...initial.sections,
      raw_text: { ...initial.sections.raw_text, content },
    },
  };
}

describe("Strata editor", () => {
  test("a legacy synthesis is only marked stale after a confirmed edit", () => {
    const opened = note("First visit").sections;
    const legacy = {
      ...opened,
      refined_text: { ...opened.refined_text, content: "Draft" },
      elaborated: { ...opened.elaborated, content: "Reading" },
    };

    expect(generationState(legacy, legacy)).toBe("unknown");
    expect(
      generationState({ ...legacy, raw_text: note("Second visit").sections.raw_text }, legacy)
    ).toBe("changed");
  });

  test("opening a page never writes a blank source", async () => {
    const write = mock(async () => {});
    const queue = createStrataSaveQueue(initial, false, {
      device: write,
      cloud: async () => {
        throw new Error("unexpected write");
      },
    });

    await Promise.all([queue.backup(), queue.sync()]);
    expect(write).not.toHaveBeenCalled();
    expect(generationState(initial.sections)).toBe("empty");
    const doc = note("--- Source 1: Untitled note [user_text] ---");
    doc.sections.raw_text.contentJson = { textSources: [{ body: "  " }] };
    expect(generationState(doc.sections)).toBe("empty");
    expect(generationState(note("saved earlier").sections)).toBe("new");
  });

  test("separate backups and cloud saves serialize writes and coalesce queued edits", async () => {
    const first = Promise.withResolvers<void>();
    let revision = 0;
    const cloud = mock(async () => {
      await first.promise;
      return { revision: ++revision, conflict: false };
    });
    const device = mock(async () => {});
    const queue = createStrataSaveQueue(initial, false, { cloud, device });
    const second = note("second");
    queue.setDocument(note("first"));
    const pending = queue.sync();
    await Promise.resolve();
    queue.setDocument(second);
    await queue.backup();
    expect(queue.cloudPending).toBe(true);
    expect(queue.devicePending).toBe(false);
    const follow = queue.sync();
    queue.setDocument(note("third"));
    first.resolve();
    await Promise.all([pending, follow, queue.sync()]);
    expect(cloud).toHaveBeenCalledTimes(2);
    expect(cloud).toHaveBeenLastCalledWith({
      pageId: "page",
      baseRevision: 1,
      writeId: expect.any(String),
      sections: [note("third").sections.raw_text],
      title: undefined,
    });
    expect(queue.cloudPending).toBe(false);
    expect(queue.devicePending).toBe(false);
  });

  test("a cloud failure stays retryable without repeating successful backup work", async () => {
    const device = mock(async () => {});
    const cloud = mock(async () => ({ revision: 1, conflict: false }));
    cloud.mockRejectedValueOnce(new Error("offline"));
    const queue = createStrataSaveQueue(initial, false, { device, cloud });
    queue.setDocument(note("pending"));
    await queue.backup();
    await expect(queue.sync()).rejects.toThrow("offline");
    expect(queue.cloudPending).toBe(true);
    await Promise.all([queue.backup(), queue.sync()]);
    expect(queue.cloudPending).toBe(false);
    expect(device).toHaveBeenCalledTimes(2);
    expect(cloud).toHaveBeenCalledTimes(2);
  });

  test("device-only pages never sync, including if a write is queued", async () => {
    const cloud = mock(async () => ({ revision: 1, conflict: false }));
    const queue = createStrataSaveQueue(initial, false, { device: async () => {}, cloud });
    queue.setDocument(note("local"));
    const sync = queue.sync();
    queue.setLocalOnly(true);
    await sync;
    await queue.sync();
    expect(cloud).not.toHaveBeenCalled();
    queue.setLocalOnly(false);
    await queue.sync();
    expect(cloud).toHaveBeenCalledTimes(1);
  });

  test("divergent drafts require a choice, another account's copy cannot win", () => {
    const device = note("device");
    const server = note("synced");
    expect(resolveEditorStart(server, device, true, false).kind).toBe("different");
    expect(resolveEditorStart(server, device, true, true)).toMatchObject({
      data: device,
      localOnly: true,
    });
    expect(resolveEditorStart(server, null, false, true).kind).toBe("unavailable");
    const foreign = buildStrataPageDefaults("page", "other account", "another");
    expect(resolveEditorStart(server, foreign, false, true).kind).toBe("unavailable");
    expect(resolveEditorStart(server, foreign, true, false)).toMatchObject({ data: server });
  });

  test("generation preserves in-flight edits, updates the baseline and reuses its title", () => {
    const result = {
      refinedText: "original",
      refinedTitle: "A new heading",
      elaborated: "original synthesis",
      rawGenerationContext: {
        lastGeneratedRawText: "original",
        lastGeneratedAt: "date",
        lastGenerationMode: "create" as const,
      },
    };
    const next = applyGeneration(note("new edits"), result, false);
    expect(next.page.title).toBe("A new heading");
    expect(next.sections.raw_text.content).toBe("new edits");
    expect(generationState(next.sections)).toBe("changed");
    expect(draftNeedsRefresh(next.sections)).toBe(true);
    const repeated = applyGeneration(
      next,
      { ...result, elaborated: "changed", refinedTitle: "Different" },
      false
    );
    expect(repeated.page.title).toBe("A new heading");
    expect(repeated.sections.elaborated).toBe(next.sections.elaborated);
    const refreshed = applyGeneration(
      repeated,
      {
        ...result,
        rawGenerationContext: { ...result.rawGenerationContext, lastGeneratedRawText: "new edits" },
      },
      false
    );

    expect(draftNeedsRefresh(refreshed.sections)).toBe(false);
    expect(generationState(refreshed.sections)).toBe("changed");
    expect(generationState(applyGeneration(note("original"), result, false).sections)).toBe(
      "current"
    );
  });
});

test("pausing cloud sync creates a device copy even before the first edit", async () => {
  const device = mock(async () => {});
  const cloud = mock(async () => ({ revision: 1, conflict: false }));
  const queue = createStrataSaveQueue(initial, false, { device, cloud });
  queue.setLocalOnly(true);
  expect(queue.devicePending).toBe(true);
  await Promise.all([queue.backup(), queue.sync()]);
  expect(device).toHaveBeenCalledWith(initial);
  expect(cloud).not.toHaveBeenCalled();
});

test("different titles and metadata are recoverable and JSON key ordering is immaterial", () => {
  const server = note("same");
  const copy = note("same");
  server.sections.raw_text.contentJson = {
    sourceComposerSettings: { toolMemory: true, toolWebSearch: true },
  };
  copy.sections.raw_text.contentJson = {
    sourceComposerSettings: { toolWebSearch: true, toolMemory: true },
  };
  expect(resolveEditorStart(server, copy, true, false).kind).toBe("ready");
  expect(
    resolveEditorStart(
      server,
      { ...copy, page: { ...copy.page, title: "My device title" } },
      true,
      false
    ).kind
  ).toBe("different");
  copy.sections.raw_text.contentJson = { sourceComposerSettings: { toolMemory: false } };
  expect(resolveEditorStart(server, copy, true, false).kind).toBe("different");
});

test("an unchanged source corpus is current after normalization, a retained synthesis stays marked", () => {
  const generated = {
    refinedText: "text",
    refinedTitle: "Title",
    elaborated: "Reading",
    rawGenerationContext: {
      lastGeneratedAt: "now",
      lastGeneratedRawText: "input",
      lastGenerationMode: "create" as const,
    },
  };
  const first = applyGeneration(note("input\n"), generated, false);
  expect(generationState(first.sections)).toBe("current");
  const retained = applyGeneration(first, generated, false);
  expect(generationState(retained.sections)).toBe("changed");
  expect(generationState(applyGeneration(retained, generated, true).sections)).toBe("current");
});
