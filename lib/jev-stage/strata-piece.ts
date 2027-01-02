import type { StrataBlock, StrataStartView } from "@/lib/schemas/gen-ui/strata-page";
import type { StrataSectionKey } from "@/lib/schemas/strata";
import type { StagePresentation } from "@/lib/stage/view-schema";

import { STAGE_OVERVIEW } from "@/lib/stage/placements";
import {
  findStagePlacement,
  initializeStageViewLayouts,
  packedStageRect,
  stageReservedRects,
} from "@/lib/stage/layout";
import {
  isStrataWidget,
  STAGE_CONTENT_RECT,
  STAGE_MAX_WIDGETS,
  type StageState,
  type StageWidget,
} from "@/lib/stage/schema";

export type StrataReceipt = {
  pageId: string;
  revision: number;
  title: string;
} & (
  | { show: "section"; section: StrataSectionKey; sourceId?: string }
  | { show?: "editor"; view: StrataStartView }
);

// Only a local tool can issue a receipt. Preparation reads, failed saves and
// requests superseded by a correction must never open a document.
export function currentStrataReceipts(
  receipts: ReadonlyMap<string, StrataReceipt>,
  steps: readonly {
    experimental_steeringMessages?: readonly unknown[];
    toolResults: readonly { toolCallId: string }[];
  }[]
): StrataReceipt[] {
  const start = steps.findLastIndex((step) => step.experimental_steeringMessages?.length);

  return steps
    .slice(Math.max(0, start))
    .flatMap((step) =>
      step.toolResults.flatMap(({ toolCallId }) => receipts.get(toolCallId) ?? [])
    );
}

/** Keep one piece per document. Only an explicit display request can replace a reader. */
export function placeStrataPiece(
  state: StageState,
  receipt: StrataReceipt,
  presentation: StagePresentation | undefined = state.presentation
): StageState | null {
  const { title, pageId, revision } = receipt;
  const existing = state.widgets
    .filter(isStrataWidget)
    .find((widget) => widget.block.pageId === pageId);

  if (existing && !receipt.show && existing.block.revision >= revision) return state;
  if (!existing && state.widgets.length >= STAGE_MAX_WIDGETS) return null;

  // A request to show a section and a later write can finish in either order.
  const commandId = crypto.randomUUID();
  const ref = {
    version: 1 as const,
    pageId,
    revision: Math.max(revision, existing?.block.revision ?? 0),
    displayRequestId: receipt.show ? commandId : existing?.block.displayRequestId,
  };
  const keepReading = !receipt.show && existing?.block.type === "strata-section";
  const block: StrataBlock = keepReading
    ? { ...existing.block, revision }
    : receipt.show === "section"
      ? { ...ref, type: "strata-section", section: receipt.section, sourceId: receipt.sourceId }
      : { ...ref, type: "strata-page", view: receipt.view };
  const reserved = stageReservedRects(state);
  const free =
    existing?.rect ??
    (state.widgets.length
      ? findStagePlacement(state.widgets, 11, 16, reserved)
      : STAGE_CONTENT_RECT);
  const piece: StageWidget = {
    ...existing,
    id: existing?.id ?? crypto.randomUUID(),
    title:
      existing && existing.block.revision > revision
        ? existing.title
        : title.trim().slice(0, 100) || "Strata",
    kind: "block",
    block,
    rect: free ?? STAGE_CONTENT_RECT,
  };
  let widgets = existing
    ? state.widgets.map((widget) => (widget === existing ? piece : widget))
    : [...state.widgets, piece];

  if (keepReading) return { ...state, widgets };
  if (!free) {
    widgets = widgets.map((widget, i) => ({ ...widget, rect: packedStageRect(i, widgets.length) }));
  }
  const target = { kind: "piece" as const, id: piece.id };

  return {
    ...state,
    widgets: initializeStageViewLayouts(widgets, reserved),
    ...(presentation
      ? { presentation: { ...presentation, view: target, page: 0, reading: false } }
      : {}),
    viewCommand: { id: commandId, target },
  };
}

export function strataCapacityNote(receipt: StrataReceipt) {
  const message = "Remove a piece to make room on Stage.";

  return receipt.show ? message : "The page was saved. " + message;
}

/** Multiple explicit section requests share the board. Ordinary reads and writes never opt in. */
export function placeStrataPieces(
  initial: StageState,
  receipts: readonly StrataReceipt[],
  presentation: StagePresentation | undefined = initial.presentation
) {
  let state = initial;
  const opened = new Set<string>();
  const notes = new Set<string>();

  for (const receipt of receipts) {
    const next = placeStrataPiece(state, receipt, presentation);

    if (!next) {
      notes.add(strataCapacityNote(receipt));
      continue;
    }
    state = next;
    if (receipt.show === "section") opened.add(receipt.pageId);
    if (receipt.show === "editor") opened.delete(receipt.pageId);
  }
  const readers = state.widgets.filter(
    (widget) => isStrataWidget(widget) && opened.has(widget.block.pageId)
  );

  if (readers.length > 1 && readers.some((reader) => reader.id === state.viewCommand?.target.id)) {
    // An existing note can otherwise leave the pair in diagonal cells. Preserve the
    // overview when already side by side and always leave individual layouts intact.
    const ordered = [...readers, ...state.widgets.filter((widget) => !readers.includes(widget))];
    const together = readers[0]!.rect.y === readers[1]!.rect.y;

    state = {
      ...state,
      widgets: together
        ? ordered
        : ordered.map((widget, index) => ({
            ...widget,
            rect: packedStageRect(index, ordered.length),
          })),
      ...(presentation
        ? { presentation: { ...presentation, view: STAGE_OVERVIEW, page: 0, reading: false } }
        : {}),
      viewCommand: { id: crypto.randomUUID(), target: STAGE_OVERVIEW },
    };
  }

  return { state, notes: [...notes] };
}
