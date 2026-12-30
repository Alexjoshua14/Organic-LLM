import { afterEach, expect, spyOn, test } from "bun:test";
import { createClient } from "@supabase/supabase-js";

import * as backend from "@/lib/supabase/server";
import * as crypto from "@/lib/crypto/message-encryption";
import { getStrataPageById, saveStrataDocument } from "@/data/supabase/strata";
import { buildStrataPageDefaults } from "@/lib/schemas/strata";
import { getLocalStrataPage, saveLocalStrataPage, localWorkLabel } from "@/lib/strata/local-store";
import { resolveEditorStart } from "@/lib/strata/editor-document";
import {
  activeSession,
  emptyWork,
  forkVersion,
  keepDraft,
  makeDraft,
  remainingMs,
  startSession,
  toggleTimer,
  updateSession,
  withWork,
  workFromSection,
  WorkDocumentSchema,
  type WorkDocument,
  type WorkTimer,
} from "@/lib/strata/work/document";

const owner = "00000000-0000-4000-8000-000000000001";
const pageId = "00000000-0000-4000-8000-000000000002";
const restores: { mockRestore(): void }[] = [];

afterEach(() => {
  while (restores.length) restores.pop()?.mockRestore();
});

function cooking(): WorkDocument {
  const draft = makeDraft({
    kind: "recipe",
    recipe: {
      title: "Field kitchen",
      servings: "two",
      steps: ["Taste", "Adjust"],
      ingredients: [{ quantity: "2", unit: "cups", name: "broth" }],
    },
  });
  const kept = keepDraft({ ...emptyWork(), draft }, 100);

  return startSession(kept, kept.versions[0]!.id, 110);
}

test("in-progress cooking stays pinned through a correction and a fork of an older version", () => {
  let doc = cooking();
  const first = doc.versions[0]!;
  const active = activeSession(doc)!;

  doc = updateSession(doc, active.id, { notes: "Too salty", step: 1, checked: [0] });
  const draft = forkVersion(first);
  if (draft.artifact.kind !== "recipe") throw new Error("Wrong kind");
  draft.artifact = { kind: "recipe", recipe: { ...draft.artifact.recipe, steps: ["Dilute"] } };
  doc = keepDraft({ ...doc, draft }, 120);
  expect(doc.versions[0]).toBe(first);
  expect(doc.versions[1]!.parentId).toBe(first.id);
  expect(activeSession(doc)).toMatchObject({ versionId: first.id, notes: "Too salty", step: 1 });
  expect(startSession(doc, doc.versions[1]!.id)).toBe(doc);
  doc = keepDraft({ ...doc, draft: forkVersion(first) }, 125);
  expect(doc.versions.map((v) => v.parentId)).toEqual([undefined, first.id, first.id]);
  expect(doc.versions[2]!.artifact).toEqual(first.artifact);
  doc = updateSession(doc, active.id, { endedAt: 130 });
  expect(activeSession(doc)).toBeUndefined();
  expect(updateSession(doc, active.id, { notes: "late write" })).toBe(doc);
  expect(WorkDocumentSchema.parse(doc).sessions[0]!.notes).toBe("Too salty");
});

test("timers reopen on wall time, stay paused and never go negative", () => {
  const timer: WorkTimer = { step: 0, durationMs: 10000, clock: { until: 15000 } };
  const paused = toggleTimer(timer, 10000);
  expect(remainingMs(paused, 80000)).toBe(5000);
  const resumed = toggleTimer(paused, 80000);
  expect(remainingMs(resumed, 84000)).toBe(1000);
  expect(remainingMs(resumed, 999999)).toBe(0);
});

test("only drafts may have unfinished fields, and dangling sessions are refused", () => {
  const draft = makeDraft({
    kind: "recipe",
    recipe: { title: "", ingredients: [{ name: "" }], steps: [""] },
  });
  const doc = { ...emptyWork(), draft };
  expect(WorkDocumentSchema.parse(doc)).toEqual(doc);
  expect(keepDraft(doc)).toBe(doc);
  expect(WorkDocumentSchema.safeParse({ ...cooking(), versions: [] }).success).toBe(false);
  const wrong = cooking();
  wrong.sessions[0]!.step = 2;
  expect(WorkDocumentSchema.safeParse(wrong).success).toBe(false);
});

function page() {
  const initial = buildStrataPageDefaults(pageId, "Kitchen", owner);
  initial.page.revision = 1;
  initial.sections.refined_text.contentJson = { generatedTitle: "Keep me" };
  initial.sections.refined_text.content = "Separate synthesis";
  initial.sections.refined_text = withWork(initial.sections.refined_text, cooking());
  return initial;
}

test("a device backup encrypts the work, keeps other fields intact and rejects damaged work", async () => {
  const data = page();
  const key = "strata:page-data:v1:" + pageId;
  const saved = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    },
  });
  try {
    await saveLocalStrataPage(data);
    const bytes = store.get(key)!;
    expect(bytes).not.toContain("Field kitchen");
    expect(bytes).not.toContain("Separate synthesis");
    const loaded = await getLocalStrataPage(pageId);
    expect(loaded?.sections).toEqual(data.sections);
    expect(await localWorkLabel(pageId, owner)).toBe(
      "Resume cooking · Step 1 of 2 · Field kitchen"
    );
    expect(await localWorkLabel(pageId, "another-owner")).toBeNull();
    expect(resolveEditorStart(data, loaded, true, false).kind).toBe("ready");
    const damaged = JSON.parse(bytes);
    damaged.sections.refined_text.contentJson.work = damaged.sections.refined_text.content;
    store.set(key, JSON.stringify(damaged));
    await expect(getLocalStrataPage(pageId)).rejects.toThrow();
  } finally {
    if (saved) Object.defineProperty(globalThis, "localStorage", saved);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("one revision-checked cloud write protects work separately and reads it back with the same owner", async () => {
  const doc = page();
  const service = crypto.createMessageEncryptionService({
    activeKeyId: "test",
    keyRegistry: { test: "synthetic-test-key" },
  });
  restores.push(spyOn(crypto, "encryptForStorage").mockImplementation(service.encryptForStorage));
  restores.push(spyOn(crypto, "decryptFromStorage").mockImplementation(service.decryptFromStorage));
  let body = "";
  const client = createClient("https://supabase.example", "synthetic-key", {
    auth: { persistSession: false, storageKey: globalThis.crypto.randomUUID() },
    global: {
      fetch: async (_input, init) => {
        if (init?.method === "POST") {
          body = String(init.body);
          return Response.json({ revision: 2, conflict: false });
        }
        return Response.json([
          { ...doc.page, revision: 2, strata_sections: JSON.parse(body).p_sections },
        ]);
      },
    },
  });
  restores.push(spyOn(backend, "supabaseServer").mockResolvedValue(client as never));
  await saveStrataDocument(
    pageId,
    owner,
    [doc.sections.refined_text],
    1,
    globalThis.crypto.randomUUID()
  );
  expect(JSON.parse(body).p_base).toBe(1);
  expect(body).not.toContain("Field kitchen");
  expect(body).not.toContain("Separate synthesis");
  const opened = await getStrataPageById(pageId);
  expect(opened?.sections.refined_text).toEqual(doc.sections.refined_text);
  expect(workFromSection(opened!.sections.refined_text)?.versions).toHaveLength(1);
});
