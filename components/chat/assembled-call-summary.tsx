import type { AssembledCallView } from "@/lib/llm/subagents/orchestrator/assembled-call";

import { accessLabel, reservationLabel } from "@/lib/llm/subagents/orchestrator/assembled-call";
import { formatTokens, formatUsd } from "@/lib/dissection/format";
import { cn } from "@/lib/utils";

/**
 * What a dispatch assembled, without assignment bodies or memory text. Safe on the thread row.
 */
export function AssembledCallSummary({
  call,
  className,
}: {
  call: AssembledCallView;
  className?: string;
}) {
  const bits = [
    call.modelName,
    call.effort !== "auto" ? `effort ${call.effort}` : null,
    call.toolsCallable === false
      ? "tools off"
      : `${call.toolCount} tool${call.toolCount === 1 ? "" : "s"}`,
    accessLabel(call),
    call.memoryCount > 0
      ? `${call.memoryCount} ${call.memoryCount === 1 ? "memory" : "memories"}`
      : null,
    reservationLabel(call),
  ].filter(Boolean);

  return (
    <p className={cn("text-xs text-muted-foreground", className)} data-assembled-call="">
      {bits.join(" · ")}
    </p>
  );
}

/** Admin-only dissection lines. Still no private context — refs, counts and estimates only. */
export function AssembledCallDiagnostics({
  call,
  specialist,
  dryRun,
}: {
  call: AssembledCallView;
  specialist?: string;
  dryRun?: boolean;
}) {
  return (
    <div className="space-y-stack-xs text-sm" data-assembled-call-diagnostics="">
      <p className="text-foreground/90">
        {[
          specialist,
          dryRun ? "sized only" : null,
          call.modelName,
          call.named ? "named" : null,
          call.effort !== "auto" ? `effort ${call.effort}` : "effort auto",
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <p className="text-xs text-muted-foreground">
        {[
          `${call.toolCount} tools`,
          accessLabel(call),
          call.withheldCount > 0 ? `${call.withheldCount} withheld` : null,
          call.toolsCallable === false ? "tool steps off" : null,
          call.memoryCount > 0 ? `${call.memoryCount} memories` : "no memories",
          call.estimatedInputTokens != null
            ? `~${formatTokens(call.estimatedInputTokens)} in`
            : null,
          call.estimatedColdCostUsd != null ? formatUsd(call.estimatedColdCostUsd) : null,
          reservationLabel(call),
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {call.memoryRefs.length > 0 ? (
        <p className="truncate font-mono text-xs text-muted-foreground">
          {call.memoryRefs.join(" · ")}
        </p>
      ) : null}
      {call.omissions.slice(0, 3).map((line) => (
        <p key={line} className="text-xs text-muted-foreground">
          {line}
        </p>
      ))}
    </div>
  );
}
