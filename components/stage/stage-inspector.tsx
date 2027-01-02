"use client";

import type { StageOperation, StageRect, StageWidget, StageState } from "@/lib/stage/schema";

import { useEffect, useState, type FormEvent } from "react";
import { X } from "lucide-react";

import { stageReservedRects, validateStageLayouts } from "@/lib/stage/layout";
import { isStrataWidget } from "@/lib/stage/schema";
import { STAGE_OVERVIEW, placeStageWidget, stageWidgetRect } from "@/lib/stage/placements";
import type { StageView } from "@/lib/stage/view-schema";

const PLACEMENT_PREVIEW_MS = 150;

export function StageInspector({
  widget,
  saving,
  onChange,
  onClose,
  state,
  onPreview,
  view = STAGE_OVERVIEW,
}: {
  widget: StageWidget;
  saving: boolean;
  onChange: (operations: StageOperation[]) => Promise<boolean>;
  onClose: () => void;
  state: StageState;
  onPreview: (rect: StageRect | null) => void;
  view?: StageView;
}) {
  const [rect, setRect] = useState<StageRect>(stageWidgetRect(widget, view));
  const [title, setTitle] = useState(widget.title);
  const [placementError, setPlacementError] = useState<string | null>(null);
  const [content, setContent] = useState(
    widget.kind === "note" ? widget.text : widget.kind === "mermaid" ? widget.code : ""
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        validateStageLayouts(
          state.widgets.map((w) => (w.id === widget.id ? placeStageWidget(w, view, rect) : w)),
          stageReservedRects(state)
        );
        setPlacementError(null);
        onPreview(rect);
      } catch {
        setPlacementError(
          "This placement needs free cells and a one-cell gap. The last valid preview is still shown."
        );
      }
    }, PLACEMENT_PREVIEW_MS);

    return () => clearTimeout(timer);
  }, [rect, state, widget.id, onPreview]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      validateStageLayouts(
        state.widgets.map((w) => (w.id === widget.id ? placeStageWidget(w, view, rect) : w)),
        stageReservedRects(state)
      );
    } catch {
      setPlacementError("This placement needs free cells and a one-cell gap.");

      return;
    }
    // A placement never needs permission to replace the underlying private reference.
    if (isStrataWidget(widget)) {
      if (await onChange([{ type: "move", id: widget.id, view, rect }])) onClose();

      return;
    }
    const placed = placeStageWidget(widget, view, rect);
    const updated: StageWidget =
      widget.kind === "note"
        ? { ...placed, kind: "note", title, text: content }
        : widget.kind === "mermaid"
          ? { ...placed, kind: "mermaid", title, code: content }
          : { ...placed, title };

    if (await onChange([{ type: "upsert", widget: updated }])) onClose();
  }

  return (
    <aside
      aria-label={`Arrange ${widget.title}`}
      className="stage-panel stage-inspector"
      role="dialog"
    >
      <header className="stage-panel-header">
        <h2>Give it space</h2>
        <button
          aria-label="Close arrangement"
          className="stage-icon-button"
          type="button"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>
      <form onSubmit={submit}>
        <p className="stage-muted">
          {view.kind === "author"
            ? `${widget.source?.name} view`
            : view.kind === "piece"
              ? "This piece’s view"
              : "All pieces view"}{" "}
          · placement is saved for this tab.
        </p>
        {!isStrataWidget(widget) && (
          <label className="stage-field">
            Title
            <input
              maxLength={100}
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
        )}
        <div className="stage-rect-fields">
          {(
            [
              ["x", "Column"],
              ["y", "Row"],
              ["w", "Width"],
              ["h", "Height"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="stage-field">
              {label}
              <input
                max={32}
                min={1}
                required
                type="number"
                value={rect[key] + (key === "x" || key === "y" ? 1 : 0)}
                onChange={(e) =>
                  setRect((r) => ({
                    ...r,
                    [key]: Number(e.target.value) - (key === "x" || key === "y" ? 1 : 0),
                  }))
                }
              />
            </label>
          ))}
        </div>
        {(widget.kind === "note" || widget.kind === "mermaid") && (
          <label className="stage-field">
            {widget.kind === "note" ? "Note" : "Mermaid source"}
            <textarea
              maxLength={widget.kind === "note" ? 4000 : 8000}
              rows={5}
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
          </label>
        )}
        <p className="stage-muted stage-placement-status" role="status">
          {placementError ??
            "Previewing placement. Place it to save; close to keep the saved position."}
        </p>
        <div className="stage-panel-actions">
          <button
            className="stage-text-button"
            disabled={saving}
            type="button"
            onClick={async () => {
              if (await onChange([{ type: "remove", id: widget.id }])) onClose();
            }}
          >
            Remove piece
          </button>
          <button className="stage-solid-button" disabled={saving} type="submit">
            {saving ? "Saving…" : "Place it"}
          </button>
        </div>
      </form>
    </aside>
  );
}
