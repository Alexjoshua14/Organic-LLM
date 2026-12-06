import { expect, test } from "bun:test";
import { resolveStageFrame, stageRectPixels } from "@/lib/stage/frame";
import {
  repairStageLayout,
  stageChromeReservations,
  validateStageLayout,
} from "@/lib/stage/layout";
import { emptyStageState, type StageRect, type StageWidget } from "@/lib/stage/schema";

const note = (x: number): StageWidget => ({
  id: crypto.randomUUID(),
  title: "Plan",
  kind: "note",
  text: "Useful work",
  rect: { x, y: 4, w: 11, h: 16 },
});
const intersects = (a: StageRect, b: StageRect) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

test("top-level Stage reservations include the latest response and composer", () => {
  for (const rect of stageChromeReservations)
    expect(() => validateStageLayout([{ ...note(8), rect }])).toThrow();
});

test("one grid fits its chrome and saved placements without overlap or coordinate projection", () => {
  const state = { ...emptyStageState(), widgets: [note(8), note(20)] };
  for (const [width, height] of [
    [1920, 900],
    [1286, 692],
    [852, 524],
    [358, 768],
  ]) {
    for (const composerHeight of [78, 190]) {
      for (const reading of [false, true]) {
        const frame = resolveStageFrame(state, { width, height, composerHeight, reading });
        expect(frame.rows).toHaveLength(32);
        expect(frame.rowOffsets.at(-1)).toBeCloseTo(height);
        const rects = [
          frame.header,
          frame.parent,
          ...frame.children,
          frame.reply,
          frame.composer,
          ...frame.pieces.map((p) => p.rect),
        ];
        for (const [i, rect] of rects.entries()) {
          expect(rect.x).toBeGreaterThanOrEqual(0);
          expect(rect.y).toBeGreaterThanOrEqual(0);
          expect(rect.x + rect.w).toBeLessThanOrEqual(32);
          expect(rect.y + rect.h).toBeLessThanOrEqual(32);
          expect(rects.slice(i + 1).some((other) => intersects(rect, other))).toBe(false);
        }
        if (!reading) {
          expect(frame.pieces.map((p) => p.rect)).toEqual(state.widgets.map((w) => w.rect));
          expect(stageRectPixels(frame, frame.pieces[0].rect).h).toBeGreaterThan(180);
        } else expect(stageRectPixels(frame, frame.reply).h).toBeGreaterThan(200);
        expect(stageRectPixels(frame, frame.composer).h).toBeCloseTo(composerHeight);
      }
    }
  }
});

test("a measured page navigation row reserves its height without moving saved cells", () => {
  const state = { ...emptyStageState(), widgets: [note(8)] };
  const options = { width: 1280, height: 692, composerHeight: 120 };
  const baseline = resolveStageFrame(state, options);
  const withPageNavigation = resolveStageFrame(state, { ...options, headerHeight: 44 });

  expect(stageRectPixels(withPageNavigation, withPageNavigation.header).h).toBe(44);
  expect(stageRectPixels(withPageNavigation, withPageNavigation.composer).h).toBe(120);
  expect(withPageNavigation.rowOffsets.at(-1)).toBeCloseTo(options.height);
  expect(withPageNavigation.pieces).toEqual(baseline.pieces);
});

test("each view renders its saved cells without projection, and repeated selection is stable", () => {
  const source = { id: crypto.randomUUID(), name: "Timing checker" };
  const state = repairStageLayout({
    ...emptyStageState(),
    widgets: [note(8), { ...note(20), source }],
  });
  const options = { width: 1200, height: 700, composerHeight: 78 };
  for (const extra of [{}, { author: source.id }, { pieceId: state.widgets[1].id }]) {
    const frame = resolveStageFrame(state, { ...options, ...extra });
    const piece = frame.pieces.find((p) => p.widget.id === state.widgets[1].id)!;
    const expected =
      "author" in extra
        ? state.widgets[1].layouts!.author!
        : "pieceId" in extra
          ? state.widgets[1].layouts!.piece!
          : state.widgets[1].rect;
    expect(piece.rect).toBe(expected);
    expect(stageRectPixels(frame, piece.rect)).toEqual(
      stageRectPixels(resolveStageFrame(state, { ...options, ...extra }), expected)
    );
  }
});

test("small saved pieces are not silently enlarged by a readability fallback", () => {
  const widget = { ...note(8), rect: { x: 13, y: 9, w: 4, h: 5 } };
  const state = { ...emptyStageState(), widgets: [widget] };
  const frame = resolveStageFrame(state, {
    width: 1366,
    height: 692,
    composerHeight: 80,
    pieceId: widget.id,
  });
  expect(frame.pieces[0].rect).toBe(widget.rect);
  expect(frame.gridLines).toContain(`${Number(frame.rowOffsets[widget.rect.y].toFixed(3))}px`);
});

test("legacy repair retains all content and rendering uses the repaired rectangles verbatim", () => {
  const state = { ...emptyStageState(), widgets: Array.from({ length: 48 }, () => note(8)) };
  const restored = repairStageLayout(state);
  expect(restored.widgets.map((w) => w.id)).toEqual(state.widgets.map((w) => w.id));
  expect(() => validateStageLayout(restored.widgets)).not.toThrow();
  const frame = resolveStageFrame(restored, { width: 1200, height: 700, composerHeight: 78 });
  expect(frame.pieces.map((p) => p.rect)).toEqual(restored.widgets.map((w) => w.rect));
});

test("the reply owns rows only on the home view and while reading, and phones give it full width", () => {
  const state = { ...emptyStageState(), widgets: [note(8)] };
  const options = { width: 1200, height: 700, composerHeight: 60 };
  const pieces = resolveStageFrame(state, options);
  expect(pieces.showReply).toBe(false);
  expect(stageRectPixels(pieces, pieces.reply).h).toBe(0);
  const home = resolveStageFrame(state, { ...options, home: true });
  expect(home.showReply).toBe(true);
  expect(stageRectPixels(home, home.reply).h).toBeGreaterThanOrEqual(36);
  // The rows the reply gives up go to the pieces.
  expect(stageRectPixels(pieces, pieces.body).h).toBeGreaterThan(
    stageRectPixels(home, home.body).h
  );
  expect(resolveStageFrame(state, { ...options, reading: true }).showReply).toBe(true);
  const overviewReply = resolveStageFrame(state, { ...options, showOverviewReply: true });

  expect(overviewReply.showReply).toBe(true);
  expect(overviewReply.pieces.map((piece) => piece.rect)).toEqual(pieces.pieces.map((piece) => piece.rect));
  expect(resolveStageFrame(state, { ...options, showOverviewReply: true, pieceId: state.widgets[0].id }).showReply).toBe(false);
  const interrupted = resolveStageFrame(state, { ...options, home: true, showHomeReply: false });

  expect(interrupted.showReply).toBe(false);
  expect(stageRectPixels(interrupted, interrupted.reply).h).toBe(0);
  for (const width of [320, 375, 430]) {
    const phone = resolveStageFrame(emptyStageState(), {
      width,
      height: 640,
      composerHeight: 80,
      home: true,
    });
    expect(phone.reply.x).toBe(0);
    expect(phone.reply.w).toBe(32);
    expect(stageRectPixels(phone, phone.parent).w).toBeGreaterThanOrEqual(160);
    expect(phone.rowOffsets.at(-1)).toBeCloseTo(640);
    expect(intersects(phone.reply, phone.composer)).toBe(false);
  }
});

test("the home mark takes Speak's center size only when its rows fit", () => {
  const state = emptyStageState();
  const roomy = { width: 1400, height: 860, composerHeight: 56 };
  const home = resolveStageFrame(state, { ...roomy, home: true });
  expect(home.hero).toBe(true);
  expect(home.centered).toBe(true);
  // 13rem mark plus its status line.
  expect(stageRectPixels(home, home.parent).h).toBeGreaterThanOrEqual(208 + 64);
  expect(resolveStageFrame(state, roomy).hero).toBe(false);
  expect(resolveStageFrame(state, { ...roomy, height: 420, home: true }).hero).toBe(false);
});
