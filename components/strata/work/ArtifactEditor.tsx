"use client";

import type { Artifact, Draft, WorkVersion } from "@/lib/strata/work/document";

import { useState } from "react";
import { ChevronDown } from "lucide-react";

import { Action, actions, disclosure, Field, muted, panel } from "./controls";
import { RecipeForm } from "./RecipeForm";
import { StudyCanvas } from "./StudyCanvas";

import { RecipeCard } from "@/components/chat/gen-ui/blocks/RecipeCard";
import { incompleteReason, titleOf } from "@/lib/strata/work/document";

export function ArtifactPreview({ artifact }: { artifact: Artifact }) {
  return artifact.kind === "study" ? (
    <StudyCanvas study={artifact.study} />
  ) : (
    <RecipeCard block={{ ...artifact.recipe, type: "recipe-card", version: 1 }} />
  );
}

export function ArtifactFields({
  artifact,
  onChange,
}: {
  artifact: Artifact;
  onChange: (next: Artifact) => void;
}) {
  return artifact.kind === "study" ? (
    <StudyCanvas study={artifact.study} onChange={(study) => onChange({ kind: "study", study })} />
  ) : (
    <RecipeForm
      recipe={artifact.recipe}
      onChange={(recipe) => onChange({ kind: "recipe", recipe })}
    />
  );
}

export function ArtifactEditor({
  draft,
  versions,
  onChange,
  onKeep,
  onDiscard,
}: {
  draft: Draft;
  versions: WorkVersion[];
  onChange: (draft: Draft) => void;
  onKeep: () => void;
  onDiscard: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const parentIndex = versions.findIndex((v) => v.id === draft.parentId);
  const parent = versions[parentIndex];
  const problem = incompleteReason(draft.artifact);

  return (
    <div className="min-w-0 space-y-stack-lg">
      <p className={muted}>Changes save as a draft. Keep a version when you’re ready to use it.</p>
      {parent && (
        <details className={panel}>
          <summary className={disclosure}>
            Compare with version {parentIndex + 1} · {titleOf(parent.artifact)}
            <ChevronDown className="size-4 shrink-0" aria-hidden />
          </summary>
          <ArtifactPreview artifact={parent.artifact} />
        </details>
      )}
      <ArtifactFields
        artifact={draft.artifact}
        onChange={(artifact) => onChange({ ...draft, artifact })}
      />
      <Field
        label="What’s worth remembering about this version? (optional)"
        value={draft.change}
        onChange={(e) => onChange({ ...draft, change: e.target.value })}
      />
      {problem && <p className={muted}>{problem}</p>}
      <div className={actions}>
        <Action variant="default" disabled={!!problem} onClick={onKeep}>
          Keep version {versions.length + 1}
        </Action>
        <Action variant="ghost" onClick={() => setConfirm(true)}>
          Discard draft
        </Action>
      </div>
      {confirm && (
        <div className={panel}>
          <p>Discard these draft changes? Kept versions and page material stay.</p>
          <div className={actions}>
            <Action onClick={onDiscard}>Discard changes</Action>
            <Action onClick={() => setConfirm(false)}>Keep editing</Action>
          </div>
        </div>
      )}
    </div>
  );
}
