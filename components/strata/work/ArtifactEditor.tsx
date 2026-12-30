"use client";

import type { Artifact, Draft, WorkVersion } from "@/lib/strata/work/document";

import { useState } from "react";
import { ChevronDown, Plus, X } from "lucide-react";

import { Action, actions, disclosure, Field, muted, panel, Note } from "./controls";
import { Changes } from "./Changes";
import { RecipeForm } from "./RecipeForm";
import { StudyCanvas } from "./StudyCanvas";

import { RecipeCard } from "@/components/chat/gen-ui/blocks/RecipeCard";
import { incompleteReason, titleOf } from "@/lib/strata/work/document";

export function ArtifactPreview({ artifact }: { artifact: Artifact }) {
  if (artifact.kind === "note")
    return (
      <article className="space-y-stack-lg">
        <h3 className="text-xl font-medium wrap-anywhere">{artifact.note.title}</h3>
        <p className="leading-relaxed whitespace-pre-wrap wrap-anywhere">{artifact.note.body}</p>
      </article>
    );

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
  if (artifact.kind === "note")
    return (
      <div className="space-y-stack-md">
        <Field
          label="Note title"
          value={artifact.note.title}
          onChange={(e) =>
            onChange({ kind: "note", note: { ...artifact.note, title: e.target.value } })
          }
        />
        <Note
          label="Text"
          value={artifact.note.body}
          rows={10}
          onChange={(e) =>
            onChange({ kind: "note", note: { ...artifact.note, body: e.target.value } })
          }
        />
      </div>
    );

  return artifact.kind === "study" ? (
    <StudyCanvas study={artifact.study} onChange={(study) => onChange({ kind: "study", study })} />
  ) : (
    <RecipeForm
      recipe={artifact.recipe}
      onChange={(recipe) => onChange({ kind: "recipe", recipe })}
    />
  );
}

export function Questions({
  draft,
  onChange,
}: {
  draft: Draft;
  onChange?: (draft: Draft) => void;
}) {
  const items = draft.questions ?? [];

  if (!items.length && !onChange) return null;

  return (
    <div className="space-y-stack-sm">
      {items.length > 0 && <h3 className="font-medium">Still open</h3>}
      {items.map((item, i) =>
        onChange ? (
          <div className="flex items-end gap-inline-sm" key={i}>
            <div className="min-w-0 flex-1">
              <Note
                label={`Open question ${i + 1}`}
                value={item}
                onChange={(e) =>
                  onChange({
                    ...draft,
                    questions: items.map((t, n) => (n === i ? e.target.value : t)),
                  })
                }
              />
            </div>
            <Action
              variant="ghost"
              aria-label={`Remove question ${i + 1}`}
              onClick={() => onChange({ ...draft, questions: items.filter((_, n) => i !== n) })}
            >
              <X aria-hidden />
            </Action>
          </div>
        ) : (
          <p className={muted} key={i}>
            {item}
          </p>
        )
      )}
      {onChange && (
        <Action variant="ghost" onClick={() => onChange({ ...draft, questions: [...items, ""] })}>
          <Plus aria-hidden />
          Keep an open question
        </Action>
      )}
    </div>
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
          <Changes previous={parent.artifact} draft={draft} onChange={onChange} />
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
      <Questions draft={draft} onChange={onChange} />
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
