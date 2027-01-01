import { afterAll, afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import * as ai from "ai";
import { MockLanguageModelV4 } from "ai/test";

import { mockModulePreservingReal } from "../helpers/module-mock";

import type { PendingJevApproval } from "@/lib/jev-stage/approvals";
import type { StrataReceipt } from "@/lib/jev-stage/strata-piece";

import * as workspace from "@/app/sandbox/prototypes/strata/load-workspace";
import * as pages from "@/data/supabase/strata";
import * as lab from "@/lib/admin/lab-access";
import { encryptForStorage } from "@/lib/crypto/message-encryption";
import * as store from "@/lib/jev-stage/store";
import { emptyJevStageBundle } from "@/lib/jev-stage/schema";
import { placeStrataPiece } from "@/lib/jev-stage/strata-piece";
import * as ergon from "@/lib/llm/ergon-config";
import { buildStrataPageDefaults } from "@/lib/schemas/strata";
import { newSource, readSources } from "@/lib/strata/editor-sources";
import { createLinkBlock, createTextBlock } from "@/lib/strata/notepad-blocks";
import { buildCorpusFromTextSources } from "@/lib/strata/text-sources";
import * as preview from "@/lib/strata/preview-read-only";

const ownerId = crypto.randomUUID();
const clerkUserId = "test";
const pageId = crypto.randomUUID();
const toolOptions = (toolCallId: string) => ({ toolCallId, messages: [], context: {} });
const title = "Seedlings";
const page = buildStrataPageDefaults(pageId, title, ownerId);
page.page.revision = 0;
const claim = mock(async (): Promise<string | null> => null);
mock.module("@/lib/redis/redis", () => ({ redis: { eval: claim } }));

// Exercise the SDK's actual approval replay. Only the final narration runs on a fake provider.
const model = new MockLanguageModelV4({
  doGenerate: {
    content: [{ type: "text", text: "Recorded." }],
    finishReason: { unified: "stop", raw: undefined },
    usage: {
      inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 2, text: 2, reasoning: 0 },
    },
    warnings: [],
  },
});
afterAll(
  mockModulePreservingReal("ai", ai, (real) => ({
    generateText: ((args: { tools: ai.ToolSet; messages: ai.ModelMessage[] }) =>
      real.generateText({
        model,
        messages: args.messages,
        tools: args.tools,
        activeTools: [],
        toolChoice: "none",
      })) as typeof ai.generateText,
    streamText: (({ tools }: { tools: ai.ToolSet }) => {
      const toolCallId = "create";
      const toolName = "create_strata_page";
      const steps = Promise.resolve(
        tools[toolName]!.execute!({ title }, toolOptions(toolCallId))
      ).then((output) => [
        { toolResults: [{ toolCallId, toolName, output }], content: [], response: {}, usage: {} },
      ]);

      return { textStream: ["Created the page."], steps, totalUsage: {}, finishReason: "stop" };
    }) as unknown as typeof ai.streamText,
  }))
);
const { openStageStrataPage } = await import("@/app/sandbox/prototypes/jev-stage/strata-action");
const { resolveJevApproval } = await import("@/lib/jev-stage/approvals");
const { streamJevRespond, applyJevRespondEffects } = await import("@/lib/jev-stage/respond");
const { createJevAppTools } = await import("@/lib/jev-stage/app-tools");

let bundle = emptyJevStageBundle();
let document = structuredClone(page);
const restores: { mockRestore(): void }[] = [];
beforeEach(() => {
  bundle = emptyJevStageBundle();
  document = structuredClone(page);
  restores.push(
    spyOn(ergon, "startErgonConnectionSnapshot").mockResolvedValue(null),
    spyOn(ergon, "ergonToolsAvailable").mockResolvedValue(false),
    spyOn(store, "readJevStage").mockImplementation(async () => bundle),
    spyOn(store, "mutateJevStage").mockImplementation(async (_owner, apply) => {
      bundle = await apply(bundle);
      return bundle;
    }),
    spyOn(pages, "getStrataPageById").mockImplementation(async () => document)
  );
});
afterEach(() => {
  while (restores.length) restores.pop()?.mockRestore();
  claim.mockReset();
});

test("a confirmed create opens the editor even alongside an ordinary reply", async () => {
  const create = spyOn(pages, "createStrataPage").mockResolvedValue(page.page);

  restores.push(create);
  const state = bundle.stage;
  const requestId = crypto.randomUUID();
  const result = await streamJevRespond({
    ownerId,
    clerkUserId,
    requestId,
    state,
    message: "Create a Strata page for seedlings.",
    onDelta: () => {},
  });
  const applied = applyJevRespondEffects({
    state,
    requestId,
    effects: result.effects,
  });

  expect(create).toHaveBeenCalledTimes(1);
  expect(result.text).toBe("Created the page.");
  expect(applied.state.widgets[0]).toMatchObject({
    title,
    block: { type: "strata-page", pageId, revision: 0, view: "sources" },
  });
  expect(applied.state.viewCommand?.target.id).toBe(applied.state.widgets[0]!.id);
});

test("rename and section writes publish a revision only after persistence succeeds", async () => {
  const readOnly = spyOn(preview, "isStrataPreviewReadOnly").mockReturnValue(false);
  const rename = spyOn(pages, "renameStrataPage").mockResolvedValue(1);
  const replace = spyOn(pages, "upsertStrataSection").mockResolvedValue(2);
  const writes = new Map();

  restores.push(readOnly, rename, replace);
  const tools = await createJevAppTools(ownerId, bundle.stage, writes);
  const args = { pageId, revision: 1, section: "refined_text", content: "Water lightly." };
  const save = tools.replace_strata_section!.execute!;

  await tools.rename_strata_page!.execute!(
    { title: "West bed", pageId, revision: 0 },
    toolOptions("rename")
  );
  expect(writes.get("rename")).toEqual({ title: "West bed", pageId, revision: 1, view: "sources" });
  await save(args, toolOptions("section"));
  expect(writes.get("section")).toEqual({ pageId, title, revision: 2, view: "refined" });
  replace.mockRejectedValueOnce(new Error("conflict"));
  await expect(save(args, toolOptions("failed"))).rejects.toThrow("conflict");
  readOnly.mockReturnValueOnce(true);
  expect(await save(args, toolOptions("preview"))).toMatchObject({ ok: false });
  const other = await createJevAppTools("different", bundle.stage, writes);

  expect(await other.replace_strata_section!.execute!(args, toolOptions("foreign"))).toMatchObject({
    ok: false,
  });
  expect(writes.size).toBe(2);
  expect(replace).toHaveBeenCalledTimes(2);
});

test("preparation reads stay silent and showing one section sends only that section to the reader", async () => {
  const receipts = new Map<string, StrataReceipt>();
  const tools = await createJevAppTools(ownerId, bundle.stage, receipts);
  const read = tools.read_strata_page!.execute!;
  const raw = document.sections.raw_text;
  const source = newSource("user_text", "Bed A", "Count the buds.");

  raw.content = buildCorpusFromTextSources([source]);
  raw.contentJson = { textSources: [source] };
  document.sections.refined_text.content = "Two buds.";
  document.sections.refined_text.contentJson = { generatedTitle: "Private metadata" };
  document.sections.elaborated.content = "Visit on Friday.";
  expect(await read({ pageId, section: "raw_text" }, toolOptions("prepare"))).toEqual({
    ok: true,
    title,
    revision: 0,
    sources: [{ id: source.id, title: source.title, kind: source.kind }],
    sections: [{ key: "raw_text", content: raw.content }],
  });
  expect(await read({ pageId, showOnStage: "section" }, toolOptions("invalid"))).toMatchObject({
    ok: false,
  });
  const other = await createJevAppTools("foreign", bundle.stage, receipts);
  const args = { pageId, section: "refined_text", showOnStage: "section" };

  expect(await other.read_strata_page!.execute!(args, toolOptions("other"))).toMatchObject({
    ok: false,
  });
  expect(receipts.size).toBe(0);
  expect(await read(args, toolOptions("read"))).toEqual({
    ok: true,
    title,
    revision: 0,
    section: "refined_text",
    showOnStage: "section",
  });
  bundle.stage = placeStrataPiece(bundle.stage, receipts.get("read")!)!;
  const piece = bundle.stage.widgets[0]!;

  expect(piece).toMatchObject({
    block: { type: "strata-section", pageId, section: "refined_text" },
  });
  expect(JSON.stringify(piece)).not.toContain("Two buds.");
  const load = spyOn(workspace, "loadStrataDocument").mockResolvedValue({
    initialData: document,
    dbAvailable: true,
  });

  restores.push(
    load,
    spyOn(lab, "requireLabAccess").mockResolvedValue({ clerkUserId, sbUserId: ownerId }),
    spyOn(preview, "isStrataPreviewReadOnly").mockReturnValue(false)
  );
  expect(await openStageStrataPage(piece.id, "other" as never)).toBeNull();
  expect(load).not.toHaveBeenCalled();
  expect(await openStageStrataPage(piece.id, "refined_text")).toEqual({
    pageId,
    title,
    revision: 0,
    section: "refined_text",
    content: "Two buds.",
    readOnly: false,
  });
  await read({ ...args, showOnStage: "editor" }, toolOptions("edit"));
  bundle.stage = placeStrataPiece(bundle.stage, receipts.get("edit")!)!;
  expect(bundle.stage.widgets).toHaveLength(1);
  expect(bundle.stage.widgets[0]).toMatchObject({
    id: piece.id,
    block: { type: "strata-page", view: "refined" },
  });
  document.page.revision = undefined;
  expect(await openStageStrataPage(piece.id, "refined_text")).toBeNull();
  expect(await read(args, toolOptions("unverified"))).toMatchObject({ ok: false });
  expect(receipts.size).toBe(2);
});

test("one saved notepad resolves by ID and never falls back to a sibling or the whole corpus", async () => {
  const receipts = new Map<string, StrataReceipt>();
  const read = (await createJevAppTools(ownerId, bundle.stage, receipts)).read_strata_page!
    .execute!;
  const other = newSource("user_text", "Same title", "A sibling note.");
  const selected = newSource("user_text", "Same title", "Only this text.");
  const raw = document.sections.raw_text;
  raw.content = buildCorpusFromTextSources([other, selected]);
  raw.contentJson = { textSources: [other, selected] };
  const args = { pageId, section: "raw_text", sourceId: selected.id } as const;
  const show = { ...args, showOnStage: "section" };
  const index = await read({ pageId, listSources: true }, toolOptions("index"));
  expect(index).toMatchObject({ sections: [], sources: [{ id: other.id }, { id: selected.id }] });
  expect(JSON.stringify(index)).not.toContain("text.");
  const preparation = await read(args, toolOptions("prepare"));
  expect(preparation).toMatchObject({ sections: [{ key: "raw_text", content: selected.body }] });
  expect(JSON.stringify(preparation)).not.toContain(other.id);
  expect(receipts.size).toBe(0);
  for (const change of [
    { sourceId: crypto.randomUUID() },
    { sourceId: "" },
    { section: "elaborated" },
    { listSources: true },
    { showOnStage: "editor" },
  ]) {
    expect(await read({ ...show, ...change }, toolOptions("bad"))).toMatchObject({ ok: false });
  }
  const display = await read(show, toolOptions("note"));
  expect(JSON.stringify(display)).not.toContain(selected.body);
  expect(receipts.size).toBe(1);
  bundle.stage = placeStrataPiece(bundle.stage, receipts.get("note")!)!;
  const piece = bundle.stage.widgets[0]!;
  expect(piece).toMatchObject({ block: { type: "strata-section", ...args } });
  expect(JSON.stringify(piece)).not.toContain(selected.body);
  const load = spyOn(workspace, "loadStrataDocument").mockResolvedValue({
    initialData: document,
    dbAvailable: true,
  });
  restores.push(
    load,
    spyOn(lab, "requireLabAccess").mockResolvedValue({ clerkUserId, sbUserId: ownerId }),
    spyOn(preview, "isStrataPreviewReadOnly").mockReturnValue(false)
  );
  expect(await openStageStrataPage(piece.id, "elaborated", selected.id)).toBeNull();
  expect(await openStageStrataPage(piece.id, "raw_text", "")).toBeNull();
  expect(load).not.toHaveBeenCalled();
  const readNote = () => openStageStrataPage(piece.id, "raw_text", selected.id);
  expect(await readNote()).toEqual({
    ...args,
    title,
    revision: 0,
    sourceTitle: selected.title,
    content: selected.body,
    readOnly: false,
  });
  raw.contentJson = { textSources: [selected, other, selected] };
  expect(await readNote()).toBeNull();
  expect(await read(show, toolOptions("duplicate"))).toMatchObject({ ok: false });
  raw.contentJson = { textSources: [other] };
  expect(await readNote()).toBeNull();
  expect(await read(show, toolOptions("gone"))).toMatchObject({ ok: false });
  expect(receipts.size).toBe(1);
});

test("source saves preserve sibling notes, blocks and preferences and refuse destructive changes", async () => {
  const save = spyOn(pages, "upsertStrataSection").mockResolvedValue(1);
  const readOnly = spyOn(preview, "isStrataPreviewReadOnly").mockReturnValue(false);

  restores.push(save, readOnly);
  const receipts = new Map<string, StrataReceipt>();
  const tools = await createJevAppTools(ownerId, bundle.stage, receipts);
  const write = tools.save_strata_source!.execute!;
  const raw = document.sections.raw_text;
  const plain = newSource("user_text", "Flowers", "One bud.");
  const imported = newSource("file", "Log", "Last week.");
  const rich = { ...newSource("user_text"), richKind: "blocknote_v1" as const };
  const linked = newSource("user_text", "Reference");
  const nodes = [imported, rich, linked, plain];
  const text = createTextBlock(plain.body);
  const link = createLinkBlock("https://example.org/notes");
  const settings = { toolMemory: false };
  const blocks = { [plain.id]: [text], [linked.id]: [link] };

  raw.content = buildCorpusFromTextSources(nodes);
  raw.contentJson = {
    textSources: nodes,
    notepadBlocksByNoteId: blocks,
    sourceComposerSettings: settings,
  };
  const original = structuredClone(raw);
  const args = { pageId, revision: 0, title: "New growth", content: "Two buds." };

  await write(args, toolOptions("append"));
  const appended = save.mock.calls[0]![0];

  expect(appended).toMatchObject({ ownerId, pageId, baseRevision: 0, sectionKey: "raw_text" });
  expect(appended.contentJson).toMatchObject({
    sourceComposerSettings: settings,
    notepadBlocksByNoteId: blocks,
  });
  const collection = readSources({
    ...raw,
    content: appended.content,
    contentJson: appended.contentJson!,
  });

  expect(collection.nodes.slice(0, -1)).toEqual(nodes);
  expect(collection.nodes.at(-1)).toMatchObject({
    title: args.title,
    body: args.content,
    kind: "user_text",
  });
  expect(appended.content).toBe(buildCorpusFromTextSources(collection.nodes));
  await write({ ...args, sourceId: plain.id }, toolOptions("edit"));
  const edited = save.mock.calls[1]![0];
  const next = [...nodes.slice(0, -1), { ...plain, title: args.title, body: args.content }];

  expect(edited.content).toBe(buildCorpusFromTextSources(next));
  expect(edited.contentJson).toEqual({
    sourceComposerSettings: settings,
    textSources: next,
    notepadBlocksByNoteId: { ...blocks, [plain.id]: [{ ...text, text: args.content }] },
  });
  expect(raw).toEqual(original);
  expect(receipts.get("edit")).toEqual({ pageId, title, revision: 1, view: "sources" });
  for (const sourceId of [crypto.randomUUID(), imported.id, linked.id, rich.id]) {
    expect(await write({ ...args, sourceId }, toolOptions("unsupported"))).toMatchObject({
      ok: false,
    });
  }
  expect(await write({ ...args, revision: 2 }, toolOptions("stale"))).toMatchObject({ ok: false });
  readOnly.mockReturnValueOnce(true);
  expect(await write(args, toolOptions("preview"))).toMatchObject({ ok: false });
  const other = await createJevAppTools("other", bundle.stage, receipts);

  expect(await other.save_strata_source!.execute!(args, toolOptions("foreign"))).toMatchObject({
    ok: false,
  });
  for (const change of [
    { textSources: [...nodes, {}] },
    { textSources: [plain, plain] },
    { notepadBlocksByNoteId: { unknown: [] } },
  ]) {
    raw.contentJson = { ...original.contentJson, ...change };
    expect(await write(args, toolOptions("unrecognized"))).toMatchObject({ ok: false });
  }
  expect(save).toHaveBeenCalledTimes(2);
  raw.contentJson = null;
  raw.content = "Before the first source.";
  await write(args, toolOptions("legacy"));
  expect(save.mock.calls[2]![0].content).toContain(raw.content);
  save.mockRejectedValueOnce(new Error("conflict"));
  await expect(write(args, toolOptions("race"))).rejects.toThrow("conflict");
  expect(receipts.size).toBe(3);
});

function approvalDecision(pending: PendingJevApproval, approved: boolean) {
  const oldSecret = process.env.ORGANIC_LLM_ROOT_SECRET;

  process.env.ORGANIC_LLM_ROOT_SECRET = crypto.randomUUID();
  restores.push({
    mockRestore() {
      if (oldSecret === undefined) delete process.env.ORGANIC_LLM_ROOT_SECRET;
      else process.env.ORGANIC_LLM_ROOT_SECRET = oldSecret;
    },
  });
  claim.mockResolvedValueOnce(
    encryptForStorage(JSON.stringify(pending), {
      userId: ownerId,
      threadId: `jev-stage:approval:${pending.id}`,
      fieldName: "jev-stage.bundle",
    })
  );
  return () =>
    resolveJevApproval({
      ownerId,
      clerkUserId,
      decision: { id: pending.id, action: "decide-approval", approved },
    });
}

for (const approved of [false, true]) {
  test(`an approval replay opens the actual saved page exactly once when approved=${approved}`, async () => {
    const replace = spyOn(pages, "upsertStrataSection").mockResolvedValue(1);

    restores.push(replace);
    const pending: PendingJevApproval = {
      id: "approval-example",
      requestId: crypto.randomUUID(),
      title: "Save synthesis",
      detail: "Replace text",
      reason: "Review",
      estimatedUsd: null,
      toolName: "replace_strata_section",
      toolCallId: "save",
      model: "openai/gpt-5-mini",
      request: "Save this synthesis.",
      input: { pageId, revision: 0, section: "elaborated", content: "Keep the soil damp." },
    };
    const decide = approvalDecision(pending, approved);
    const result = await decide();

    expect(result?.bundle?.stage.widgets).toHaveLength(approved ? 1 : 0);
    if (approved) {
      const piece = bundle.stage.widgets[0]!;

      expect(piece).toMatchObject({ block: { pageId, view: "synthesis", revision: 1 } });
      expect(bundle.stage.viewCommand?.target).toEqual({ kind: "piece", id: piece.id });
      expect(JSON.stringify(piece)).not.toContain("Keep the soil damp.");
    }
    expect(await decide()).toBeNull();
    expect(replace).toHaveBeenCalledTimes(approved ? 1 : 0);
  });
}

test("approving a source note refreshes the existing reader without changing its focus", async () => {
  const save = spyOn(pages, "upsertStrataSection").mockResolvedValue(1);

  restores.push(save);
  bundle.stage = placeStrataPiece(bundle.stage, {
    pageId,
    title,
    revision: 0,
    show: "section",
    section: "refined_text",
  })!;
  const previous = bundle.stage;
  const decide = approvalDecision(
    {
      id: "approval-source",
      requestId: crypto.randomUUID(),
      title: "Save source note",
      detail: "One note",
      reason: "Review",
      estimatedUsd: null,
      toolName: "save_strata_source",
      toolCallId: "source",
      model: "openai/gpt-5-mini",
      request: "Add a source note.",
      input: { pageId, revision: 0, title: "Soil", content: "Damp after rain." },
    },
    true
  );

  await decide();
  expect(bundle.stage.widgets).toHaveLength(1);
  expect(bundle.stage.widgets[0]).toMatchObject({
    id: previous.widgets[0]!.id,
    block: { type: "strata-section", pageId, section: "refined_text", revision: 1 },
  });
  expect(bundle.stage.viewCommand).toEqual(previous.viewCommand);
  expect(JSON.stringify(bundle.stage.widgets)).not.toContain("Damp after rain.");
  expect(await decide()).toBeNull();
  expect(save).toHaveBeenCalledTimes(1);
});

test("the action requires a current private widget, the correct profile and a synced snapshot", async () => {
  const access = spyOn(lab, "requireLabAccess").mockResolvedValue({
    clerkUserId,
    sbUserId: ownerId,
  });
  const load = spyOn(workspace, "loadStrataDocument").mockResolvedValue({
    initialData: page,
    dbAvailable: true,
  });
  const readOnly = spyOn(preview, "isStrataPreviewReadOnly").mockReturnValue(false);

  restores.push(access, load, readOnly);
  bundle.stage = placeStrataPiece(bundle.stage, { pageId, revision: 0, title, view: "sources" })!;
  const id = bundle.stage.widgets[0]!.id;

  expect(await openStageStrataPage("local-example")).toBeNull();
  expect(access).not.toHaveBeenCalled();
  access.mockResolvedValueOnce(null);
  expect(await openStageStrataPage(id)).toBeNull();
  expect(await openStageStrataPage(pageId)).toBeNull();
  expect(load).not.toHaveBeenCalled();
  for (const changed of [
    { owner_id: "foreign" },
    { id: crypto.randomUUID() },
    { revision: undefined },
  ]) {
    load.mockResolvedValueOnce({
      initialData: { ...page, page: { ...page.page, ...changed } },
      dbAvailable: true,
    });
    expect(await openStageStrataPage(id)).toBeNull();
  }
  load.mockResolvedValueOnce({ initialData: page, dbAvailable: false }).mockResolvedValueOnce(null);
  expect(await openStageStrataPage(id)).toBeNull();
  expect(await openStageStrataPage(id)).toBeNull();
  readOnly.mockReturnValueOnce(true);
  expect(await openStageStrataPage(id)).toEqual({ initialData: page, readOnly: true });
  expect(await openStageStrataPage(id)).toEqual({ initialData: page, readOnly: false });
  expect(load).toHaveBeenLastCalledWith(pageId);
  bundle.stage.widgets = [];
  expect(await openStageStrataPage(id)).toBeNull();
});
