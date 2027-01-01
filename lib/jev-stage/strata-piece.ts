import type { StrataBlock, StrataStartView } from "@/lib/schemas/gen-ui/strata-page";
import type { StrataSectionKey } from "@/lib/schemas/strata";
import type { StagePresentation } from "@/lib/stage/view-schema";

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
} & ({ show: "section"; section: StrataSectionKey } | { show?: "editor"; view: StrataStartView });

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
      ? { ...ref, type: "strata-section", section: receipt.section }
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
