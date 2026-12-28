import { PerfMark } from "@/components/perf/perf-mark";
import { Skeleton } from "@/components/third-party/ui/skeleton";
import { PERF_PHASES } from "@/lib/perf/journeys";
import { cn } from "@/lib/utils";

/** Same neutral, reduced-motion-safe pulse as the Usage panel skeleton. */
function Placeholder({ className }: { className: string }) {
  return (
    <Skeleton className={cn("bg-muted-foreground/10 motion-reduce:animate-none", className)} />
  );
}

/**
 * Arcadia thread loading: the thread column and composer dock in their real places, so the page
 * fills in instead of swapping a centred blob for a layout. Server-rendered, CSS-only motion.
 */
export function ArcadiaPageLoading({ markPerf = true }: { markPerf?: boolean }) {
  return (
    <>
      {markPerf ? <PerfMark name={PERF_PHASES.chatLoadingShown} /> : null}
      <div
        aria-busy="true"
        aria-live="polite"
        className="flex h-full w-full min-w-0 flex-col overflow-hidden"
        role="status"
      >
        <span className="sr-only">Loading thread</span>
        <div aria-hidden className="min-h-0 flex-1 px-inset-lg pt-stack-5xl sm:px-7">
          <div className="mx-auto flex w-full max-w-232 flex-col gap-8">
            <Placeholder className="ml-auto h-11 w-3/5 rounded-2xl" />
            <div className="space-y-stack-md">
              <Placeholder className="h-4 w-full" />
              <Placeholder className="h-4 w-11/12" />
              <Placeholder className="h-4 w-4/5" />
              <Placeholder className="h-4 w-2/5" />
            </div>
          </div>
        </div>
        <div aria-hidden className="shrink-0 px-inset-lg pb-1 sm:px-7 md:pb-4">
          <Placeholder className="mx-auto h-14 w-full max-w-4xl rounded-2xl" />
        </div>
      </div>
    </>
  );
}
