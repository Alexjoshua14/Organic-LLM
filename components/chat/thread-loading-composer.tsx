import { COMPACT_ROW_BAND, COMPOSER_DEFAULT_PLACEHOLDER } from "./core-input/compact-row";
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
function DraftLine({ compact = false }: { compact?: boolean }) {
  return (
    <div className="relative flex grow items-center py-stack-sm text-base leading-snug sm:leading-normal">
      <span className={cn("invisible whitespace-nowrap", compact && "px-inset-sm")}>
        {COMPOSER_DEFAULT_PLACEHOLDER}
      </span>
      <span className="absolute inset-x-0 flex items-center">
        {/* When the draft fills the whole row the tools are below it. The space
            taken by the leading button (row width minus draft width) collapses. */}
        {compact && <span className="w-8 max-w-[calc(100cqi-100%)] pointer-coarse:w-11" />}
        <span
          className={cn("h-2.5 w-24 rounded-full bg-muted-foreground/15", compact && "ml-inset-md")}
        />
      </span>
    </div>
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
        {/* Use the label's intrinsic width and the real touch targets. On narrow phones
            the tools wrap below the draft, just as the editor's measured row does. */}
        <div className="thread-input-row @container relative flex-wrap gap-inline-xs p-inset-sm">
          <DraftLine compact />
          <div className={COMPACT_ROW_BAND}>
            <span className="w-8 pointer-coarse:w-11" />
            <span className="grid size-8 place-items-center pointer-coarse:size-11">
              <span className="size-3 rounded-full bg-muted-foreground/15" />
            </span>
            <span className="grid size-8 place-items-center pointer-coarse:size-11">
              <span className="size-3 rounded-full bg-muted-foreground/15" />
            </span>
            <span className="w-9 pointer-coarse:w-11" />
          </div>
          <span className="absolute bottom-inset-sm left-inset-sm grid size-8 place-items-center pointer-coarse:size-11">
            <span className="size-4 rounded-md bg-muted-foreground/15" />
          </span>
          <span className="absolute right-inset-sm bottom-inset-sm size-9 rounded-full bg-muted-foreground/15 pointer-coarse:size-11" />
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
