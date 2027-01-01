"use client";

import type { StageOperation, StageWidget as Widget } from "@/lib/stage/schema";
import type { StageView } from "@/lib/stage/view-schema";

import dynamic from "next/dynamic";
import { Component, memo, type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowUpRight, Move } from "lucide-react";

import { StageWeb } from "./stage-web";
import { StageChat } from "./stage-chat";
import { StageCollection, StageRecall } from "./stage-knowledge";

import { GenUIRenderer } from "@/components/chat/gen-ui/GenUIRenderer";
import { RecipeCard } from "@/components/chat/gen-ui/blocks/RecipeCard";
import { ChatMessageMarkdown } from "@/components/chat/chat-message-markdown";
import { stageCellStyle } from "@/lib/stage/frame";
import { isStrataWidget } from "@/lib/stage/schema";
import { cn } from "@/lib/utils";

const Diagram = dynamic(
  () => import("@/components/blog/mermaid-diagram").then((m) => m.MermaidDiagram),
  {
    ssr: false,
    loading: () => <p className="stage-muted">Opening diagram…</p>,
  }
);

class PieceBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed)
      return <p role="alert">This piece couldn’t be displayed. Try reloading the stage.</p>;

    return this.props.children;
  }
}

// Geometry changes never re-run Markdown, recipe, or Mermaid rendering.
const PieceContent = memo(
  function PieceContent({
    widget,
    onChange,
    strataFocused,
    strataVisible,
    onArrange,
    onStrataView,
  }: {
    widget: Widget;
    onChange?: (operations: StageOperation[]) => Promise<boolean>;
    strataFocused: boolean;
    strataVisible: boolean;
    onArrange: (id: string) => void;
    onStrataView?: (view: StageView) => void;
  }) {
    return (
      <PieceBoundary>
        {widget.kind === "note" && (
          <div className="stage-prose">
            <ChatMessageMarkdown content={widget.text} id={widget.id} wrapCodeBlocks />
          </div>
        )}
        {widget.kind === "mermaid" && (
          <Diagram
            code={widget.code}
            diagramId={widget.id}
            title={widget.title}
            variant="canvas"
            expandOnDoubleClick
          />
        )}
        {widget.kind === "recipe" && <RecipeCard block={widget.recipe} />}
        {widget.kind === "web" && <StageWeb url={widget.url} title={widget.title} />}
        {widget.kind === "block" && (
          <GenUIRenderer
            data={widget.block}
            messageId={widget.id}
            strataHost={
              isStrataWidget(widget) && onStrataView
                ? {
                    kind: "stage",
                    widgetId: widget.id,
                    title: widget.title,
                    focused: strataFocused,
                    visible: strataVisible,
                    arrange: () => onArrange(widget.id),
                    select: onStrataView,
                  }
                : undefined
            }
          />
        )}
        {widget.kind === "chat" && <StageChat threadId={widget.threadId} widgetId={widget.id} />}
        {widget.kind === "collection" && <StageCollection widget={widget} onChange={onChange} />}
        {widget.kind === "recall" && <StageRecall widget={widget} />}
      </PieceBoundary>
    );
  },
  (a, b) =>
    JSON.stringify({ ...a.widget, rect: undefined, layouts: undefined }) ===
      JSON.stringify({ ...b.widget, rect: undefined, layouts: undefined }) &&
    a.onChange === b.onChange &&
    a.strataFocused === b.strataFocused &&
    a.strataVisible === b.strataVisible &&
    a.onArrange === b.onArrange &&
    a.onStrataView === b.onStrataView
);

export const StageWidget = memo(function StageWidget({
  widget,
  selected,
  onSelect,
  hidden = false,
  stored,
  onChange,
  className,
  strataFocused = false,
  onStrataView,
}: {
  widget: Widget;
  selected: boolean;
  onSelect: (id: string) => void;
  hidden?: boolean;
  /** The saved widget. `widget` may carry a view-local rect; edits must never persist that. */
  stored?: Widget;
  onChange?: (operations: StageOperation[]) => Promise<boolean>;
  /** Extra classes for the piece, such as a lab's Lumen surface. */
  className?: string;
  strataFocused?: boolean;
  onStrataView?: (view: StageView) => void;
}) {
  const reduced = useReducedMotion();

  return (
    <motion.article
      hidden={hidden}
      inert={hidden}
      aria-label={widget.title}
      className={cn(
        "stage-piece",
        className,
        isStrataWidget(widget) &&
          (strataFocused
            ? "max-md:h-full"
            : "max-md:has-[[data-strata-reader]]:h-[calc(50%_-_var(--spacing)*2)] max-md:has-[[data-strata-reader]]:min-h-40")
      )}
      data-kind={widget.kind}
      data-selected={selected}
      data-widget-id={widget.id}
      style={stageCellStyle(widget.rect)}
      layout={hidden ? false : "position"}
      transition={{ layout: { duration: reduced ? 0 : 0.14, ease: "easeOut" } }}
    >
      <div className="stage-piece-actions">
        <button
          aria-label={`Arrange ${widget.title}`}
          aria-pressed={selected}
          className="stage-icon-button"
          title="Arrange this piece"
          type="button"
          onClick={() => onSelect(widget.id)}
        >
          <Move size={14} />
        </button>
        {widget.kind === "web" && (
          <a
            className="stage-icon-button"
            aria-label={`Open ${widget.title} in a new tab`}
            href={widget.url}
            rel="noopener noreferrer"
            target="_blank"
          >
            <ArrowUpRight size={14} />
          </a>
        )}
        {widget.kind === "chat" && (
          <a
            className="stage-icon-button"
            aria-label={`Open ${widget.title} as a full conversation`}
            href={`/chat/${widget.threadId}`}
          >
            <ArrowUpRight size={14} />
          </a>
        )}
      </div>
      {(widget.kind === "chat" || widget.kind === "collection" || widget.kind === "recall") && (
        <h2 className="stage-piece-title">{widget.title}</h2>
      )}
      <div className="stage-piece-content">
        <PieceContent
          widget={stored ?? widget}
          onChange={onChange}
          strataFocused={strataFocused}
          strataVisible={!hidden && isStrataWidget(widget)}
          onArrange={onSelect}
          onStrataView={onStrataView}
        />
      </div>
    </motion.article>
  );
});
