import { expect, test } from "bun:test";
import { z } from "zod";

import { applyJevRespondEffects, emptyJevRespondEffects } from "@/lib/jev-stage/respond";
import {
  currentStrataReceipts,
  placeStrataPiece,
  type StrataReceipt,
} from "@/lib/jev-stage/strata-piece";
import { createRenderGenUiTool } from "@/lib/llm/gen-ui-tool";
import { RenderGenUiSchema } from "@/lib/llm/compile-speak-tools";
import { catalogShowcases } from "@/lib/sandbox/gen-ui-lab-showcases";
import {
  genUIBlockToMarkdown,
  genUIBlockToMarkdownLoose,
  safeParseGenUIBlock,
  STRATA_PAGE_FALLBACK,
} from "@/lib/schemas/gen-ui";
import {
  FIXTURE_STRATA_PAGE as block,
  FIXTURE_STRATA_SECTION as section,
} from "@/lib/schemas/gen-ui/fixtures";
import { createJevApprovalPolicy } from "@/lib/jev-stage/approval-policy";
import { parseDesignerBlock } from "@/lib/stage/block-shapes";
import { applyStageOperations, packedStageRect, validateStageLayouts } from "@/lib/stage/layout";
import { mergeStageDesignPlan } from "@/lib/stage/reconcile";
import {
  emptyStageState,
  StageStateSchema,
  STAGE_CONTENT_RECT,
  STAGE_MAX_WIDGETS,
} from "@/lib/stage/schema";

const save: StrataReceipt = {
  pageId: block.pageId,
  title: "Field notes",
  revision: 1,
  view: "sources",
};

test("a successful write opens one focused piece and later saves retain its identity", () => {
  const state = emptyStageState();
  const prior = {
    id: crypto.randomUUID(),
    title: "Survey",
    rect: STAGE_CONTENT_RECT,
    kind: "note" as const,
    text: "Keep the rest of the board.",
  };
  state.widgets.push(prior);
  const response = applyJevRespondEffects({
    state,
    requestId: crypto.randomUUID(),
    settings: {
      presentation: {
        view: { kind: "overview", id: null },
        width: 800,
        height: 640,
        composerHeight: 80,
      },
    },
    effects: { ...emptyJevRespondEffects(), strataReceipts: [save] },
  });
  const first = response.state;
  const piece = first.widgets[1]!;

  expect(first.widgets[0]).toMatchObject({ id: prior.id, text: prior.text });
  expect(piece).toMatchObject({ title: save.title, block, layouts: { piece: STAGE_CONTENT_RECT } });
  expect(first.viewCommand?.target).toEqual({ kind: "piece", id: piece.id });
  expect(first.presentation?.view).toEqual(first.viewCommand!.target);
  expect(StageStateSchema.safeParse(first).success).toBe(true);
  validateStageLayouts(first.widgets);
  expect(response.note).toBeNull();

  const second = placeStrataPiece(first, {
    ...save,
    revision: 2,
    title: "Visit",
    view: "synthesis",
  })!;

  expect(second.widgets).toHaveLength(2);
  expect(second.widgets[1]).toMatchObject({
    id: piece.id,
    rect: piece.rect,
    title: "Visit",
    block: { view: "synthesis" },
  });
  expect(second.viewCommand!.id).not.toBe(first.viewCommand!.id);
  expect(placeStrataPiece(second, save)).toBe(second);
  expect(placeStrataPiece(second, { ...save, revision: 2 })).toBe(second);
  const other = placeStrataPiece(second, { ...save, pageId: crypto.randomUUID() })!;

  expect(other.widgets).toHaveLength(3);
  expect(other.viewCommand!.target.id).not.toBe(piece.id);
  validateStageLayouts(other.widgets);
});

test("the same piece can show one section and update it without taking the reader elsewhere", () => {
  const stage = placeStrataPiece(emptyStageState(), save)!;
  const show = {
    pageId: save.pageId,
    revision: 1,
    title: save.title,
    show: "section" as const,
    section: "refined_text" as const,
  };
  const reading = placeStrataPiece(stage, show)!;
  const piece = reading.widgets[0]!;

  expect(piece).toMatchObject({ id: stage.widgets[0]!.id, block: section });
  expect(StageStateSchema.safeParse(reading).success).toBe(true);
  const updated = placeStrataPiece(reading, { ...save, revision: 2, title: "New title" })!;

  expect(updated.widgets).toHaveLength(1);
  expect(updated.widgets[0]).toMatchObject({
    id: piece.id,
    title: "New title",
    block: { ...section, revision: 2 },
  });
  expect(updated.viewCommand).toBe(reading.viewCommand);
  expect(placeStrataPiece(updated, save)).toBe(updated);
  const later = placeStrataPiece(updated, { ...show, section: "elaborated" as const })!;

  expect(later.widgets[0]).toMatchObject({
    id: piece.id,
    title: "New title",
    block: { type: "strata-section", section: "elaborated", revision: 2 },
  });
  expect(
    placeStrataPiece(later, { ...save, show: "editor", revision: 2 })?.widgets[0]
  ).toMatchObject({ id: piece.id, block: { type: "strata-page", view: "sources" } });
});

test("two explicit readers share the board and resizing never changes a private reference", () => {
  const first = {
    pageId: save.pageId,
    title: save.title,
    revision: 1,
    show: "section" as const,
    section: "refined_text" as const,
  };
  const second = { ...first, pageId: crypto.randomUUID(), title: "Orchard" };
  const display = (requests: StrataReceipt[]) =>
    applyJevRespondEffects({
      state: emptyStageState(),
      requestId: crypto.randomUUID(),
      effects: { ...emptyJevRespondEffects(), strataReceipts: requests },
      settings: {
        presentation: {
          view: { kind: "organic", id: null },
          width: 1400,
          height: 880,
          composerHeight: 90,
        },
      },
    }).state;
  const overview = { kind: "overview" as const, id: null };
  const pair = display([first, second, { ...save, revision: 2 }]);
  expect(pair.viewCommand?.target).toEqual(overview);
  expect(pair.presentation?.view).toEqual(overview);
  expect(StageStateSchema.safeParse(pair).success).toBe(true);
  expect(pair.widgets).toHaveLength(2);
  const [left, right] = pair.widgets;
  expect(left!.rect.x + left!.rect.w).toBeLessThan(right!.rect.x);
  expect(left!.rect.y).toEqual(right!.rect.y);
  expect(left).toMatchObject({
    block: { pageId: first.pageId, revision: 2, type: "strata-section" },
  });
  const smaller = { ...left!.rect, w: left!.rect.w - 2, h: left!.rect.h - 3 };
  const move = { type: "move" as const, id: left!.id, rect: smaller, view: overview };
  const resized = applyStageOperations(pair.widgets, [move]);
  expect(resized[0]).toEqual({ ...left!, rect: smaller });
  expect(resized[1]).toEqual(right!);
  expect(() => applyStageOperations(pair.widgets, [{ ...move, rect: right!.rect }])).toThrow();
  const refreshed = placeStrataPiece({ ...pair, widgets: resized }, { ...save, revision: 3 })!;
  expect(refreshed.widgets[0]?.rect).toEqual(smaller);
  expect(refreshed.viewCommand).toBe(pair.viewCommand);
  expect(display([first, first]).viewCommand?.target.kind).toBe("piece");
  const prior = display([{ ...save, pageId: crypto.randomUUID(), title: "Prior" }]);
  const combined = applyJevRespondEffects({
    state: prior,
    requestId: crypto.randomUUID(),
    effects: { ...emptyJevRespondEffects(), strataReceipts: [first, second] },
  }).state;
  expect(combined.widgets[0]!.rect.y).toEqual(combined.widgets[1]!.rect.y);
  expect(combined.widgets[2]).toMatchObject({ id: prior.widgets[0]!.id, title: "Prior" });
  validateStageLayouts(combined.widgets);
  expect(display([first, second, { ...save, show: "editor" }]).viewCommand?.target.kind).toBe(
    "piece"
  );
});

test("source edits need review and section references cannot be minted through gen UI tools", () => {
  const policy = createJevApprovalPolicy("openai/gpt-5-mini", "Add a note to Strata.");

  expect(policy("save_strata_source", {}, true)).not.toBeNull();
  expect(safeParseGenUIBlock(section).ok).toBe(true);
  expect(safeParseGenUIBlock({ ...section, section: "unknown" }).ok).toBe(false);
  expect(safeParseGenUIBlock({ ...section, content: "hidden" }).ok).toBe(false);
  expect(genUIBlockToMarkdown(section)).toBe(STRATA_PAGE_FALLBACK);
  expect(genUIBlockToMarkdownLoose({ ...section, content: "hidden" })).toBe(STRATA_PAGE_FALLBACK);
  expect(RenderGenUiSchema.safeParse({ block: section }).success).toBe(false);
  expect(parseDesignerBlock(JSON.stringify(section)).ok).toBe(false);
  expect(
    (createRenderGenUiTool().inputSchema as z.ZodType).safeParse({ block: section }).success
  ).toBe(false);
  expect(catalogShowcases("strata-section").map((p) => p.id)).toEqual([
    "refined",
    "synthesis",
    "sources",
    "notepad",
  ]);
  const sourceId = crypto.randomUUID();
  expect(safeParseGenUIBlock({ ...section, sourceId }).ok).toBe(false);
  expect(safeParseGenUIBlock({ ...section, section: "raw_text", sourceId }).ok).toBe(true);
  expect(safeParseGenUIBlock({ ...section, section: "raw_text", sourceId: "unknown" }).ok).toBe(
    false
  );
});

test("a full board keeps all pieces and reports the saved page", () => {
  const state = emptyStageState();
  state.widgets = Array.from({ length: STAGE_MAX_WIDGETS }, (_, i) => ({
    id: crypto.randomUUID(),
    title: "Note",
    rect: packedStageRect(i, STAGE_MAX_WIDGETS),
    kind: "note",
    text: "Keep",
  }));
  const applied = applyJevRespondEffects({
    state,
    requestId: crypto.randomUUID(),
    effects: { ...emptyJevRespondEffects(), strataReceipts: [save] },
  });

  expect(applied.state).toBe(state);
  expect(applied.note).toContain("saved");
});

test("only executed writes after the last correction can open an editor", () => {
  const receipts = new Map([
    ["first", save],
    ["second", { ...save, revision: 2 }],
  ]);
  const prior = { toolResults: [{ toolCallId: "first" }] };
  const correction = {
    experimental_steeringMessages: [{}],
    toolResults: [{ toolCallId: "other" }],
  };

  expect(currentStrataReceipts(receipts, [prior, correction])).toEqual([]);
  expect(
    currentStrataReceipts(receipts, [
      prior,
      correction,
      { toolResults: [{ toolCallId: "second" }] },
    ])
  ).toEqual([{ ...save, revision: 2 }]);
  expect(currentStrataReceipts(new Map(), [prior])).toEqual([]);
});

test("references are displayable but reject document text, untrusted creation and disclosure", () => {
  const injected = { ...block, ownerId: "owner", content: "private text" };

  expect(safeParseGenUIBlock(block).ok).toBe(true);
  expect(safeParseGenUIBlock(injected).ok).toBe(false);
  expect(safeParseGenUIBlock({ ...block, pageId: "local-example" }).ok).toBe(false);
  expect(genUIBlockToMarkdown(block)).toBe(STRATA_PAGE_FALLBACK);
  expect(genUIBlockToMarkdownLoose(injected)).toBe(STRATA_PAGE_FALLBACK);
  expect(parseDesignerBlock(JSON.stringify(block)).ok).toBe(false);
  expect(RenderGenUiSchema.safeParse({ block }).success).toBe(false);
  const receipt = { ...save, content: "private text", ownerId: "owner" };
  expect(placeStrataPiece(emptyStageState(), receipt)?.widgets[0]).toMatchObject({ block });
  expect(JSON.stringify(placeStrataPiece(emptyStageState(), receipt))).not.toContain(
    "private text"
  );
  for (const config of ["all", "display-only", { allowComposition: true }] as const) {
    const input = createRenderGenUiTool(config).inputSchema as z.ZodType;
    expect(input.safeParse({ block }).success).toBe(false);
  }
  const presets = catalogShowcases("strata-page");

  expect(presets.map(({ block }) => block.type === "strata-page" && block.view)).toEqual([
    "sources",
    "refined",
    "compare",
    "synthesis",
    "settings",
  ]);
});

test("ordinary operations and a fresh designer result cannot replace a private editor", () => {
  const state = placeStrataPiece(emptyStageState(), save)!;
  const widget = state.widgets[0]!;
  const upsert = { type: "upsert" as const, widget };

  expect(() => applyStageOperations([], [upsert])).toThrow("Strata");
  expect(() => applyStageOperations(state.widgets, [upsert])).toThrow("Strata");
  expect(
    mergeStageDesignPlan(
      state,
      state,
      {
        fresh: true,
        operations: [{ operation: "remove", targetId: widget.id }],
      },
      new Map()
    )
  ).toEqual(state.widgets);
  expect(applyStageOperations(state.widgets, [{ type: "remove", id: widget.id }])).toEqual([]);
});
