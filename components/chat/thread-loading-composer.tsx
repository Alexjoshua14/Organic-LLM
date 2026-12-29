import { COMPACT_ROW_BAND, COMPACT_ROW_LINE } from "./core-input/compact-row";
import { CORE_INPUT_LAYOUT } from "./core-input/layout-breakpoints";
import "./core-input/compact.css";

import { homeComposerGlassSurface } from "@/components/design-system/primitives";
import { cn } from "@/lib/utils";
import "@/styles/ChatPageLoading.css";

// CoreInput measures the prompt, not the viewport. A sidebar or split pane can make even a
// desktop composer compact. Container queries work before there is a client to measure it.
const classicLayout = `
  @container thread-input (width >= ${CORE_INPUT_LAYOUT.condensedAtPx}px) {
    .thread-input-adaptive {
      --thread-input-radius: var(--radius-xl);
      --thread-input-compact: none;
      --thread-input-footer: flex;
    }
  }
`;

/** One paragraph, its block padding and its margins, just like the empty editor. */
function DraftLine() {
  return (
    <div className="box-content flex h-lh items-center py-stack-sm text-base leading-snug sm:leading-normal">
      <span className="h-2.5 w-24 max-w-full rounded-full bg-muted-foreground/15" />
    </div>
  );
}

function Tools() {
  return (
    <>
      <span className="grid size-8 place-items-center pointer-coarse:size-11">
        <span className="size-3 rounded-full bg-muted-foreground/15" />
      </span>
      <span className="grid size-8 place-items-center pointer-coarse:size-11">
        <span className="size-3 rounded-full bg-muted-foreground/15" />
      </span>
    </>
  );
}

export function ThreadLoadingComposer({ compact }: { compact: boolean }) {
  return (
    <div
      aria-hidden
      className="thread-input-placeholder pointer-events-none @container/thread-input"
    >
      {!compact && <style>{classicLayout}</style>}
      <div
        className={cn(
          homeComposerGlassSurface,
          "thread-input-shell shadow-xs",
          !compact && "thread-input-adaptive"
        )}
        data-loading-composer=""
      >
        <div className="core-input-compact-row thread-input-row">
          <div
            className={cn(
              COMPACT_ROW_BAND,
              "core-input-reflow-lead w-8 justify-center pointer-coarse:w-11"
            )}
          >
            <span className="size-4 rounded-md bg-muted-foreground/15" />
          </div>
          <div className={cn(COMPACT_ROW_LINE, "core-input-reflow-area px-inset-sm")}>
            <DraftLine />
          </div>
          <div className={cn(COMPACT_ROW_BAND, "core-input-reflow-trail")}>
            <Tools />
          </div>
          <span className="core-input-reflow-send size-9 rounded-full bg-muted-foreground/15 pointer-coarse:size-11" />
        </div>
        {!compact && (
          <div className="thread-input-footer flex-col px-inset-md">
            <DraftLine />
            <div className="flex items-center justify-between gap-inline-sm pt-1.5 pb-3">
              <div className="flex items-center gap-inline-sm">
                <span className="size-6 rounded-md bg-muted-foreground/10" />
                <span className="size-6 rounded-md bg-muted-foreground/10" />
                <span className="ml-inline-sm h-5 w-24 rounded-md bg-muted-foreground/10" />
              </div>
              <div className="flex items-center gap-inline-xs">
                <span className="mx-inline-sm size-3 rounded-full bg-muted-foreground/15" />
                <span className="mx-inline-sm size-3 rounded-full bg-muted-foreground/15" />
                <span className="size-8 rounded-md bg-muted-foreground/20" />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
