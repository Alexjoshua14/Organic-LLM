import { ArrowUp, BrainCircuit, Globe, Mic, Plus, SlidersHorizontal, Volume2 } from "lucide-react";

import { composerLumenButtonClasses } from "../composer-action-classes";

import {
  COMPACT_ROW_BAND,
  COMPACT_SUBMIT_CLASS,
  COMPOSER_DEFAULT_PLACEHOLDER,
} from "./compact-row";
import { CORE_INPUT_LAYOUT } from "./layout-breakpoints";
import "./compact.css";

import { homeComposerGlassSurface } from "@/components/design-system/primitives";
import { buttonVariants } from "@/components/third-party/ui/button";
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

const restingAction = composerLumenButtonClasses(false, "inline-flex items-center justify-center");
const touchAction = cn(restingAction, "pointer-coarse:size-11");

// The live glyphs morph from these same Lucide shapes. Avoid bringing an editor, motion
// controllers or an attachment provider into the route just to draw their resting state.
function SendArrow({ compact = false }: { compact?: boolean }) {
  return (
    <span
      className={cn(
        buttonVariants(),
        "size-8 p-0 shadow-none",
        compact && composerLumenButtonClasses(true, COMPACT_SUBMIT_CLASS),
        compact && "absolute right-inset-sm pointer-coarse:size-11"
      )}
      data-shell-action="send"
    >
      <ArrowUp className="size-4" />
    </span>
  );
}

function DraftActions({ compact = false }: { compact?: boolean }) {
  const control = compact ? touchAction : restingAction;

  return (
    <>
      <span className={control} data-shell-action="add">
        <Plus className="size-4" />
      </span>
      <span className={control} data-shell-action="mic">
        <Mic className="size-4" />
      </span>
      <SendArrow compact={compact} />
    </>
  );
}

function DraftLine({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={cn(
        "relative flex grow items-center py-stack-sm text-base leading-snug sm:leading-normal",
        compact && "self-center"
      )}
    >
      {/* Intrinsic label width decides when the tools wrap, exactly as in the live row. */}
      <span className={cn("invisible whitespace-nowrap", compact && "px-inset-sm")}>
        {COMPOSER_DEFAULT_PLACEHOLDER}
      </span>
      <span className="absolute inset-x-0 flex items-center">
        {/* The settings button sits below the hint on the stacked layout. */}
        {compact && <span className="w-8 shrink-0 max-w-[calc(100cqi-100%)] pointer-coarse:w-11" />}
        <span
          className={cn(
            "shrink-0 whitespace-nowrap text-muted-foreground",
            compact && "ml-inset-md"
          )}
          data-shell-hint=""
        >
          {COMPOSER_DEFAULT_PLACEHOLDER}
        </span>
      </span>
    </div>
  );
}

/** Render the known CoreInput controls in the first HTML. Never guess a model, a tool's
 * selected state or whether a response is in progress before the thread has arrived. */
export function CoreInputShell({ compact }: { compact: boolean }) {
  return (
    <div
      aria-hidden
      className="thread-input-shell-host pointer-events-none @container/thread-input"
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
        <div className="thread-input-row @container relative flex-wrap items-start gap-inline-xs p-inset-sm">
          <DraftLine compact />
          <div className={COMPACT_ROW_BAND}>
            {/* The two outside controls stay flush with the shell on both layouts. */}
            <span className="w-8 pointer-coarse:w-11" />
            <span className={cn(touchAction, "absolute left-inset-sm")} data-shell-action="options">
              <SlidersHorizontal className="size-4" />
            </span>
            <DraftActions compact />
            <span className="w-9 pointer-coarse:w-11" />
          </div>
        </div>
        {!compact && (
          <div className="thread-input-footer flex-col px-inset-md">
            <DraftLine />
            <div className="flex items-center justify-between gap-inline-xs pt-1.5 pb-3">
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-0.5">
                  <span className={restingAction}>
                    <Globe className="size-4" />
                  </span>
                  <span className={restingAction}>
                    <BrainCircuit className="size-4" />
                  </span>
                </div>
                <span className={restingAction}>
                  <Volume2 className="size-4" />
                </span>
              </div>
              <div className="flex items-center gap-inline-xs">
                <DraftActions />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
