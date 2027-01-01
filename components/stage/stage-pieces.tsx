"use client";

import type { StageOperation, StageRect, StageWidget as Widget } from "@/lib/stage/schema";
import type { StageView } from "@/lib/stage/view-schema";

import { useEffect, useState } from "react";

import { StageWidget } from "./stage-widget";

/** Visit lazily; tuck visited pieces away without losing their SVG, chat, or scroll state. */
export function StagePieces({
  widgets,
  visible,
  selectedId,
  onArrange,
  onChange,
  pieceClassName,
  focusedPieceId,
  onStrataView,
}: {
  widgets: Widget[];
  visible: { widget: Widget; rect: StageRect }[];
  selectedId: string | null;
  onArrange: (id: string) => void;
  onChange?: (operations: StageOperation[]) => Promise<boolean>;
  pieceClassName?: string;
  focusedPieceId?: string | null;
  onStrataView?: (view: StageView) => void;
}) {
  const [visited, setVisited] = useState<string[]>([]);

  useEffect(() => {
    setVisited((current) => {
      const next = [...new Set([...current, ...visible.map((p) => p.widget.id)])].filter((id) =>
        widgets.some((w) => w.id === id)
      );

      return next.length === current.length && next.every((id, i) => id === current[i])
        ? current
        : next;
    });
  }, [visible, widgets]);

  return widgets
    .filter((w) => visited.includes(w.id) || visible.some((p) => p.widget.id === w.id))
    .map((widget) => {
      const placement = visible.find((p) => p.widget.id === widget.id);

      return (
        <StageWidget
          key={widget.id}
          widget={placement?.widget ?? widget}
          stored={widget}
          hidden={!placement}
          selected={widget.id === selectedId}
          onSelect={onArrange}
          onChange={onChange}
          className={pieceClassName}
          strataFocused={!!placement && focusedPieceId === widget.id}
          onStrataView={onStrataView}
        />
      );
    });
}
