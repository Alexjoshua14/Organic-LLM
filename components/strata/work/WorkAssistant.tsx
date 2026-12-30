"use client";

import type { ChatModel } from "@/lib/schemas/chat-models";
import type { ChatEffortLevel } from "@/lib/schemas/chat-effort";
import type { Draft } from "@/lib/strata/work/document";
import type { WorkResponse } from "@/lib/strata/work/assistance";
import type { Material } from "./MaterialPicker";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronDown, Pencil, Square } from "lucide-react";

import { MaterialPicker, collectDisclosure, shareNothing } from "./MaterialPicker";
import { Action, actions, disclosure, heading, muted, panel } from "./controls";
import { Changes } from "./Changes";
import { ArtifactFields, ArtifactPreview } from "./ArtifactEditor";

import { CoreInput } from "@/components/chat/core-input";
import { PromptInputProvider } from "@/components/third-party/ai-elements/prompt-input";
import { models } from "@/lib/schemas/chat-models";
import {
  WorkRequestSchema,
  WorkResponseSchema,
  proposalDraft,
  workModel,
} from "@/lib/strata/work/assistance";
import { incompleteReason } from "@/lib/strata/work/document";

type Preview = {
  output: WorkResponse;
  candidate: Draft | null;
  titles: string[];
  sourceIds: string[];
  request: string;
  totalMs: number;
};

const seconds = (ms: number) => (ms / 1000).toFixed(2) + " s";

function Receipt({ preview }: { preview: Preview }) {
  const { output, titles } = preview;
  const { calls } = output;
  const billed = calls.every((call) => call.basis === "billed");
  const cost = calls.every((call) => call.costUsd !== null)
    ? `${billed ? "" : "≈"}$${calls.reduce((sum, call) => sum + call.costUsd!, 0).toFixed(5)}`
    : "Cost incomplete";

  return (
    <details className={panel}>
      <summary className={disclosure}>
        {calls.length} {calls.length === 1 ? "call" : "calls"} · {seconds(preview.totalMs)} · {cost}
        <ChevronDown className="size-4" aria-hidden />
      </summary>
      <p className={muted}>
        Round trip, including {seconds(output.elapsedMs)} for the model workflow. Calls can overlap.
      </p>
      {calls.map((call, index) => (
        <div key={index} className="space-y-stack-xs text-sm wrap-anywhere">
          <p className="font-medium">
            {call.passage
              ? `Scout · ${titles[call.passage - 1]}`
              : call.role === "lead"
                ? "Lead"
                : "Independent reader"}{" "}
            · {call.model}
          </p>
          <p className={muted}>
            {call.ok ? "Completed" : "Failed"} · {seconds(call.elapsedMs)} ·{" "}
            {call.inputTokens ?? "?"} in{" "}
            {call.cachedInputTokens != null && `(${call.cachedInputTokens} cached) `}/{" "}
            {call.outputTokens ?? "?"} out ·{" "}
            {call.costUsd === null
              ? "Cost unavailable"
              : `$${call.costUsd.toFixed(6)} ${call.basis}`}
          </p>
        </div>
      ))}
      {output.readings.map((reading) => (
        <div className="space-y-stack-sm border-t pt-stack-sm" key={reading.passage}>
          <h4 className="text-sm font-medium wrap-anywhere">{titles[reading.passage - 1]}</h4>
          {reading.quotes.map((q, i) => (
            <p key={i} className={muted}>
              “{q.quote}” · {q.note}
            </p>
          ))}
          {reading.limitation && <p className={muted}>{reading.limitation}</p>}
        </div>
      ))}
    </details>
  );
}

function Review({
  preview,
  previous,
  replacing,
  onChange,
  onApply,
  onSteer,
  onDismiss,
}: {
  preview: Preview;
  previous?: Draft;
  replacing: boolean;
  onChange: (draft: Draft) => void;
  onApply: (draft: Draft) => void;
  onSteer: () => void;
  onDismiss: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const { output, candidate, titles } = preview;
  const { proposal, reader } = output;
  const problem = candidate && incompleteReason(candidate.artifact);

  return (
    <section aria-label="Preview" className="space-y-stack-lg">
      <p className={muted}>{preview.request}</p>
      <p className="whitespace-pre-wrap leading-relaxed wrap-anywhere">{proposal.response}</p>
      {output.warnings.map((warning, i) => (
        <p className={muted} role="status" key={i}>
          {warning}
        </p>
      ))}
      {proposal.unresolved.length > 0 && (
        <div className={panel}>
          <h3 className="font-medium">Still open</h3>
          {candidate && (
            <p className={muted}>Check any questions you want to keep with the draft.</p>
          )}
          {proposal.unresolved.map((item, i) =>
            candidate ? (
              <label
                key={i}
                className="flex min-h-11 items-center gap-inline-md text-sm wrap-anywhere"
              >
                <input
                  className="organic-focus size-5 shrink-0 accent-foreground"
                  type="checkbox"
                  checked={candidate.questions?.includes(item) ?? false}
                  onChange={(e) =>
                    onChange({
                      ...candidate,
                      questions: e.target.checked
                        ? [...(candidate.questions ?? []), item]
                        : (candidate.questions ?? []).filter((q) => q !== item),
                    })
                  }
                />
                <span>{item}</span>
              </label>
            ) : (
              <p key={i} className={muted}>
                {item}
              </p>
            )
          )}
        </div>
      )}
      {reader && (
        <div className={panel}>
          <h3 className="font-medium">An independent first impression</h3>
          <p className="wrap-anywhere">{reader.reaction}</p>
          {reader.question && <p className={muted}>{reader.question}</p>}
          <p className={muted}>
            This reader saw only the work sample. Its response was kept separate from the lead.
          </p>
        </div>
      )}
      {proposal.evidence.map((item, index) => (
        <blockquote
          key={index}
          className="space-y-stack-xs border-l pl-inset-md text-sm wrap-anywhere"
        >
          <p>“{item.quote}”</p>
          <p className={muted}>
            {titles[item.passage - 1]} · {item.note}
          </p>
        </blockquote>
      ))}
      {candidate && (
        <>
          {previous && (
            <Changes previous={previous.artifact} draft={candidate} onChange={onChange} />
          )}
          {previous && (
            <details className={panel}>
              <summary className={disclosure}>
                Before this preview
                <ChevronDown className="size-4" aria-hidden />
              </summary>
              <ArtifactPreview artifact={previous.artifact} />
            </details>
          )}
          <Action onClick={() => setEditing(!editing)}>
            <Pencil aria-hidden />
            {editing ? "See preview" : "Edit preview"}
          </Action>
          {editing ? (
            <ArtifactFields
              artifact={candidate.artifact}
              onChange={(artifact) => onChange({ ...candidate, artifact })}
            />
          ) : (
            <ArtifactPreview artifact={candidate.artifact} />
          )}
          {problem && <p className={muted}>{problem}</p>}
          <p className={muted}>
            This is a preview.{" "}
            {replacing ? "Using it replaces the current draft." : "Using it creates a draft."} Kept
            versions stay unchanged.
          </p>
        </>
      )}
      <div className={actions}>
        {candidate && (
          <Action variant="default" disabled={!!problem} onClick={() => onApply(candidate)}>
            {replacing ? "Replace draft" : "Use as draft"}
          </Action>
        )}
        {!candidate && (
          <Action
            onClick={() => {
              const note = proposalDraft(
                { ...proposal, note: { title: "", body: proposal.response } },
                preview.sourceIds
              );

              if (note) {
                onChange(note);
                setEditing(true);
              }
            }}
          >
            Turn into a note
          </Action>
        )}
        <Action onClick={onSteer}>{candidate ? "Steer this preview" : "Ask again"}</Action>
        <Action variant="ghost" onClick={onDismiss}>
          Dismiss
        </Action>
      </div>
      <Receipt preview={preview} />
    </section>
  );
}

export function WorkAssistant({
  pageId,
  initial,
  material,
  replacing,
  onClose,
  onApply,
}: {
  pageId: string;
  initial?: Draft;
  material: Omit<Material, "artifact">;
  replacing: boolean;
  onClose: () => void;
  onApply: (draft: Draft) => void;
}) {
  const [base, setBase] = useState(initial);
  const [share, setShare] = useState(shareNothing);
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [restore, setRestore] = useState<{ id: number; text: string; onlyIfEmpty: boolean }>();
  const active = useRef<AbortController | null>(null);
  const lastText = useRef("");
  const model = useRef<ChatModel>(models.openai.sol);
  const effort = useRef<ChatEffortLevel>("low");
  const web = useRef(false);
  const memory = useRef(false);
  const content = { ...material, artifact: base?.artifact };
  const { selected, valid, payload } = collectDisclosure(content, share);
  const top = useRef<HTMLDivElement>(null);

  const hasPreview = preview !== undefined;

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    top.current?.scrollIntoView({ block: "start" });
  }, [hasPreview]);

  const retry = (message: string) => {
    setError(message);
    setRestore((prior) => ({
      id: (prior?.id ?? 0) + 1,
      text: lastText.current,
      onlyIfEmpty: true,
    }));
  };
  const stop = async () => {
    if (!active.current) return;
    active.current.abort();
    active.current = null;
    setBusy(false);
    retry("Stopped. No changes were made. Calls already started may still be billed.");
  };
  const send = async (prompt: string) => {
    if (active.current) return;
    lastText.current = prompt;
    if (!workModel(model.current.id))
      return retry("Choose a model that supports zero data retention.");
    const parsed = WorkRequestSchema.safeParse({
      pageId,
      prompt,
      modelId: model.current.id,
      effort: effort.current,
      ...payload,
    });

    if (!valid || !parsed.success)
      return retry("Check the selected passages and size of your request.");
    const controller = new AbortController();

    active.current = controller;
    const started = performance.now();

    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/prototypes/strata/work", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
        signal: controller.signal,
      });
      const result = await response.json().catch(() => null);

      if (controller.signal.aborted) return;
      if (!response.ok)
        return retry(
          typeof result?.error === "string" ? result.error : "Couldn’t finish a preview."
        );
      const output = WorkResponseSchema.parse(result);

      setPreview({
        output,
        candidate: proposalDraft(
          output.proposal,
          selected.map((s) => s.id),
          share.artifact ? base : undefined
        ),
        titles: selected.map((s) => s.title),
        sourceIds: selected.map((s) => s.id),
        totalMs: performance.now() - started,
        request: prompt,
      });
    } catch {
      if (!controller.signal.aborted) retry("The preview didn’t finish. Your work is unchanged.");
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  };

  return (
    <div ref={top} className="mx-auto max-w-3xl space-y-stack-lg">
      <div className={actions}>
        <Action variant="ghost" onClick={onClose}>
          <ArrowLeft aria-hidden />
          Back to work
        </Action>
        <h2 className={heading}>{preview ? "Preview" : "Ask Organic"}</h2>
      </div>
      {preview ? (
        <Review
          preview={preview}
          previous={share.artifact || replacing ? base : undefined}
          replacing={replacing}
          onChange={(candidate) => setPreview({ ...preview, candidate })}
          onApply={onApply}
          onDismiss={onClose}
          onSteer={() => {
            if (preview.candidate) {
              setBase(preview.candidate);
              setShare({ ...share, artifact: true, freshReader: false });
            }
            setRestore(undefined);
            setPreview(undefined);
          }}
        />
      ) : (
        <>
          <fieldset disabled={busy} className="min-w-0">
            <MaterialPicker material={content} value={share} onChange={setShare} />
          </fieldset>
          <p className={muted}>
            Ask a question or describe what you’d like to make. Nothing is applied until you decide.
          </p>
          {/* Same text-only CoreInput as Stage. The lab's isolated setting scope also
            disables thread references, saved preferences and network draft previews. */}
          <PromptInputProvider>
            <CoreInput
              variant="stage-beta"
              presentation="next"
              labPreview
              hideWebMemorySpeechToggles
              showContextBudget={false}
              modelRef={model}
              effortRef={effort}
              useWebSearchRef={web}
              useMemoriesRef={memory}
              defaultModel={models.openai.sol}
              defaultEffort="low"
              defaultMemories={false}
              defaultWebSearch={false}
              placeholder="Ask or steer a change…"
              composerInject={restore}
              sendMessage={async (input) => {
                if (input && "text" in input && typeof input.text === "string")
                  await send(input.text);
              }}
              stop={stop}
              status={busy ? "streaming" : "ready"}
              disabled={!valid}
            />
          </PromptInputProvider>
          {busy && (
            <div className={actions}>
              <span role="status" className={muted}>
                Preparing a preview…
              </span>
              <Action onClick={() => void stop()}>
                <Square aria-hidden />
                Stop
              </Action>
            </div>
          )}
          {error && (
            <p role="alert" className={muted}>
              {error}
            </p>
          )}
        </>
      )}
    </div>
  );
}
