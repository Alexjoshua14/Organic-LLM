"use client";

import type { DreamProposal, DreamReview } from "@/lib/memory/dream/types";
import type { MemoryCollection } from "./memory-management";

import { useEffect, useRef, useState } from "react";

import { MemoryChangedError, readMemoryView } from "./memory-management";
import { memoryDate, memoryOrigin } from "./memory-record-controls";

import { Button } from "@/components/third-party/ui/button";

const labels: Record<DreamProposal["type"], string> = {
  stale: "Possibly outdated",
  conflict: "Conflicting details",
  duplicate: "Possible duplicate",
  consolidation: "Related memories",
};

export function MemoryReview({
  collection,
  sequence,
  onComplete,
  onRefresh,
}: {
  collection: MemoryCollection;
  sequence?: number;
  onComplete: (sequence: number) => void;
  onRefresh: () => void;
}) {
  const [review, setReview] = useState<DreamReview | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);

  useEffect(() => () => pending.current?.abort(), []);

  if (!collection.enabled) {
    return (
      <p className="text-sm text-muted-foreground">
        Saved memory is off. Turn it on to review changes.
      </p>
    );
  }

  const records = new Map(collection.items.map((item) => [item.id, item]));

  async function inspect(since?: number) {
    if (pending.current) return;
    const controller = new AbortController();

    pending.current = controller;
    setRunning(true);
    setError("");
    setReview(null);
    try {
      const result = await readMemoryView("review", controller.signal, since);

      if (controller.signal.aborted) return;
      if (
        result.generation !== collection.generation ||
        result.proposals.some((proposal) =>
          proposal.evidence.some((evidence) => {
            const item = records.get(evidence.id);

            return item?.status !== "active" || item.revision !== evidence.revision;
          })
        )
      )
        throw new MemoryChangedError();

      setReview(result);
      // Never advance past omitted groups. Keep the cursor only while the lens is mounted.
      if (result.omittedGroups === 0) onComplete(result.sequence);
    } catch (error) {
      if (!controller.signal.aborted) {
        setError(
          error instanceof MemoryChangedError
            ? error.message
            : "Could not review these memories. No changes were made."
        );
      }
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setRunning(false);
    }
  }

  return (
    <section aria-label="Memory review" className="space-y-stack-lg">
      <p className="text-sm leading-relaxed text-muted-foreground">
        Check related memories for duplicates, conflicts or outdated details. This review is
        read-only. You can make corrections yourself in Active.
      </p>
      <div className="flex flex-wrap gap-inline-sm">
        <Button
          className="min-h-11"
          disabled={running}
          size="sm"
          type="button"
          variant="outline"
          onClick={() => void inspect(sequence)}
        >
          {running
            ? "Reviewing…"
            : sequence === undefined
              ? "Review memories"
              : "Review new changes"}
        </Button>
        {sequence !== undefined && (
          <Button
            className="min-h-11"
            disabled={running}
            size="sm"
            type="button"
            variant="ghost"
            onClick={() => void inspect()}
          >
            Review again
          </Button>
        )}
      </div>
      {error && (
        <div className="space-y-stack-sm">
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
          <Button size="sm" type="button" variant="outline" onClick={onRefresh}>
            Refresh memories
          </Button>
        </div>
      )}
      {review && (
        <>
          <p className="text-sm text-muted-foreground" role="status">
            {review.groupsConsidered} {review.groupsConsidered === 1 ? "group" : "groups"} reviewed.
            {review.proposals.length === 0 && " No suggestions in these groups."}
            {review.omittedGroups > 0 &&
              ` Review incomplete. Up to ${review.omittedGroups} possible groups skipped.`}
          </p>
          <ol className="space-y-stack-md">
            {review.proposals.map((proposal) => (
              <li
                key={`${proposal.type}-${proposal.memoryIds.join("/")}`}
                className="space-y-stack-sm rounded-xl border border-border/50 p-inset-lg"
              >
                <h4 className="text-sm font-medium">
                  {labels[proposal.type]}
                  {proposal.disposition === "clarify" && " · Needs clarification"}
                </h4>
                <p className="break-words text-xs text-muted-foreground">
                  Subject · {proposal.subject ?? "Unknown"}
                  <br />
                  Scope · {proposal.scope ?? "Unknown"}
                </p>
                <p className="text-sm leading-relaxed">{proposal.reason}</p>
                {proposal.evidence.map((source) => {
                  const item = records.get(source.id)!;

                  return (
                    <figure
                      key={item.id}
                      className="space-y-stack-xs border-l border-border pl-inset-md"
                    >
                      <blockquote className="whitespace-pre-wrap break-words text-sm">
                        {item.text}
                      </blockquote>
                      <figcaption className="text-xs leading-relaxed text-muted-foreground">
                        {memoryOrigin(item.source)} · Revision {item.revision} ·{" "}
                        {memoryDate(source.recordedAt ?? item.createdAt)}
                        {source.validFrom && <span className="block">From {source.validFrom}</span>}
                        {source.validUntil && (
                          <span className="block">Until {source.validUntil}</span>
                        )}
                      </figcaption>
                    </figure>
                  );
                })}
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}
