"use client";

import type { Artifact, Draft } from "@/lib/strata/work/document";

import { ArrowRight, Undo2 } from "lucide-react";

import { Action, muted, panel } from "./controls";

import { artifactChanges } from "@/lib/strata/work/changes";

export function Changes({
  previous,
  draft,
  onChange,
}: {
  previous: Artifact;
  draft: Draft;
  onChange?: (next: Draft) => void;
}) {
  if (previous.kind !== draft.artifact.kind)
    return (
      <p className={muted}>
        The format changes from a {previous.kind} to a {draft.artifact.kind}.
      </p>
    );
  const changes = artifactChanges(previous, draft.artifact);

  if (!changes.length) return <p className={muted}>The content is unchanged.</p>;

  return (
    <div className={panel}>
      <h3 className="font-medium">What changed · {changes.length}</h3>
      {changes.map(({ label, before, after, restore }) => (
        <div key={label} className="space-y-stack-xs border-t pt-stack-sm">
          <p className={muted}>{label}</p>
          <div className="flex flex-wrap items-center gap-inline-md text-sm whitespace-pre-wrap wrap-anywhere">
            <span className="text-muted-foreground">
              <span className="sr-only">Previously </span>
              {before || "Empty"}
            </span>
            <ArrowRight aria-hidden className="size-4 shrink-0" />
            <span>
              <span className="sr-only">Now </span>
              {after || "Empty"}
            </span>
            {onChange && (
              <Action
                variant="ghost"
                className="ml-auto"
                aria-label={`Restore ${label}`}
                onClick={() => onChange({ ...draft, artifact: restore() })}
              >
                <Undo2 aria-hidden />
                Restore
              </Action>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
