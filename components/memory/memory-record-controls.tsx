"use client";

import type { MemoryRecord, MemorySource } from "@/lib/memory/lifecycle/state";
import type { MemoryMutation, OnMemoryResult } from "./memory-management";

import { useEffect, useId, useRef, useState } from "react";
import { Archive, ArchiveRestore, Pencil, Trash2 } from "lucide-react";

import { changeMemory, MemoryChangedError } from "./memory-management";

import { Button } from "@/components/third-party/ui/button";
import { Textarea } from "@/components/third-party/ui/textarea";

const CORRECTION_LIMIT = 12_000;

export function memoryDate(value?: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return "Date unknown";

  return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function memoryOrigin(source: MemorySource) {
  if (source.kind === "legacy") return "Source unknown";

  if (source.channel === "correction") return "Your correction";
  if (source.channel === "delphi" && source.speaker === "assistant")
    return "Delphi save · Assistant draft";

  const speaker = {
    user: "Your message",
    assistant: "Assistant message",
    other: "Other speaker",
    unknown: "Speaker unknown",
  }[source.speaker];

  return `${source.kind === "explicit" ? "Explicit save" : "Inferred"} · ${speaker}`;
}

function SourceReference({ source }: { source: MemorySource }) {
  if (source.kind === "legacy") return <p>No source was recorded for this memory.</p>;

  return (
    <>
      {source.threadId && <p className="break-all">Thread · {source.threadId}</p>}
      {source.messageId && <p className="break-all">Message · {source.messageId}</p>}
      {source.callId && <p className="break-all">Tool call · {source.callId}</p>}
    </>
  );
}

function MemoryHistory({ item }: { item: MemoryRecord }) {
  return (
    <details className="text-xs leading-relaxed text-muted-foreground">
      <summary className="organic-focus w-fit cursor-pointer rounded-md py-inset-sm">
        Source and history
      </summary>
      <div className="space-y-stack-sm rounded-lg bg-muted/20 p-inset-md">
        <p>
          {memoryOrigin(item.source)} · Revision {item.revision}
        </p>
        <SourceReference source={item.source} />
        {item.subject && <p className="break-words">Subject · {item.subject}</p>}
        {item.scope && <p className="break-words">Scope · {item.scope}</p>}
        {item.kind && <p>Type · {item.kind}</p>}
        {item.validFrom && <p>From {item.validFrom}</p>}
        {item.validUntil && <p>Until {item.validUntil}</p>}
        {item.history.length === 0 ? (
          <p>No earlier versions recorded.</p>
        ) : (
          <ol className="space-y-stack-md">
            {[...item.history].reverse().map((entry) => (
              <li
                key={entry.revision}
                className="space-y-stack-xs border-t border-border/50 pt-stack-sm"
              >
                <p>
                  {{ archive: "Archived", restore: "Restored", correct: "Corrected" }[entry.action]}
                  {" · "}
                  {memoryDate(entry.at)}
                </p>
                <p className="whitespace-pre-wrap break-words text-sm text-foreground">
                  {entry.text}
                </p>
                <p>
                  {memoryOrigin(entry.source)} · Revision {entry.revision}
                </p>
                <SourceReference source={entry.source} />
              </li>
            ))}
          </ol>
        )}
      </div>
    </details>
  );
}

export function EraseScope() {
  return (
    <p className="text-xs leading-relaxed text-muted-foreground">
      Erasure removes the saved memory and revision history. Original chats and separately shared
      feedback remain. Removal from old summaries, legacy SQLite history and backups can’t be
      verified. Requests already sent to a model can’t be recalled.
    </p>
  );
}

type ControlsProps = {
  item: MemoryRecord;
  generation: number;
  enabled: boolean;
  onResult: OnMemoryResult;
};

export function MemoryRecordControls({ item, generation, enabled, onResult }: ControlsProps) {
  const id = useId();
  const [panel, setPanel] = useState<"correct" | "erase" | null>(null);
  const [text, setText] = useState(item.text);
  const [pending, setPending] = useState<MemoryMutation["action"] | null>(null);
  const saving = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const cancelErase = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (panel === "correct") editor.current?.focus();
    else if (panel === "erase") cancelErase.current?.focus();
    else if (wasOpen.current) trigger.current?.focus();
    wasOpen.current = panel !== null;
  }, [panel]);

  async function save(mutation: MemoryMutation) {
    if (saving.current) return;
    saving.current = true;
    setPending(mutation.action);
    try {
      const update = await changeMemory(item, mutation, generation);

      onResult(update);
    } catch (error) {
      onResult({
        error:
          error instanceof MemoryChangedError
            ? "Your memories changed. Check the latest version before trying again."
            : "Could not confirm this change. Check its current status before trying again.",
      });
    } finally {
      saving.current = false;
      setPending(null);
    }
  }

  function cancel() {
    setPanel(null);
    setText(item.text);
  }

  function cancelOnEscape(event: React.KeyboardEvent) {
    if (event.key !== "Escape" || pending) return;
    event.stopPropagation();
    cancel();
  }

  if (item.status === "erased") return null;

  return (
    <div className="space-y-stack-sm">
      {item.status !== "erasing" && <MemoryHistory item={item} />}
      {item.status === "erasing" ? (
        <Button
          className="min-h-11"
          disabled={Boolean(pending)}
          size="sm"
          type="button"
          variant="outline"
          onClick={() => void save({ action: "retryErase", confirmErase: true })}
        >
          {pending ? "Retrying…" : "Retry erasure"}
        </Button>
      ) : panel === "correct" && enabled ? (
        <form
          className="space-y-stack-sm"
          onSubmit={(event) => {
            event.preventDefault();
            if (text.trim() && text.trim() !== item.text.trim()) {
              void save({ action: "correct", text: text.trim() });
            }
          }}
        >
          <label className="text-sm font-medium" htmlFor={id}>
            Correct this memory
          </label>
          <Textarea
            ref={editor}
            className="max-h-60 resize-y"
            disabled={Boolean(pending)}
            id={id}
            maxLength={CORRECTION_LIMIT}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={cancelOnEscape}
          />
          <p className="text-xs leading-relaxed text-muted-foreground">
            Organic will use the correction. The previous version stays in history.
          </p>
          <div className="flex flex-wrap gap-inline-sm">
            <Button
              className="min-h-11"
              disabled={Boolean(pending) || !text.trim() || text.trim() === item.text.trim()}
              size="sm"
              type="submit"
              onKeyDown={cancelOnEscape}
            >
              {pending ? "Saving…" : "Save correction"}
            </Button>
            <Button
              className="min-h-11"
              disabled={Boolean(pending)}
              size="sm"
              type="button"
              variant="ghost"
              onClick={cancel}
              onKeyDown={cancelOnEscape}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : panel === "erase" ? (
        <section
          aria-labelledby={id}
          className="space-y-stack-sm rounded-xl border border-destructive/40 p-inset-md"
        >
          <h4 className="text-sm font-medium" id={id}>
            Erase permanently? This can’t be undone.
          </h4>
          <EraseScope />
          <div className="flex flex-wrap gap-inline-sm">
            <Button
              ref={cancelErase}
              className="min-h-11"
              disabled={Boolean(pending)}
              size="sm"
              type="button"
              variant="outline"
              onClick={cancel}
              onKeyDown={cancelOnEscape}
            >
              Cancel
            </Button>
            <Button
              className="min-h-11"
              disabled={Boolean(pending)}
              size="sm"
              type="button"
              variant="destructive"
              onClick={() => void save({ action: "erase", confirmErase: true })}
              onKeyDown={cancelOnEscape}
            >
              {pending ? "Erasing…" : "Confirm permanent erase"}
            </Button>
          </div>
        </section>
      ) : (
        <div className="flex flex-wrap items-center gap-inline-sm">
          {item.status === "active" ? (
            <>
              <Button
                className="min-h-11"
                disabled={Boolean(pending)}
                size="sm"
                type="button"
                variant="outline"
                onClick={() => void save({ action: "archive" })}
              >
                <Archive aria-hidden className="size-4" />
                {pending === "archive" ? "Archiving…" : "Archive"}
              </Button>
              {enabled && (
                <Button
                  ref={trigger}
                  className="min-h-11"
                  disabled={Boolean(pending)}
                  size="sm"
                  type="button"
                  variant="ghost"
                  onClick={() => setPanel("correct")}
                >
                  <Pencil aria-hidden className="size-4" />
                  Correct
                </Button>
              )}
            </>
          ) : (
            <>
              {enabled && (
                <Button
                  className="min-h-11"
                  disabled={Boolean(pending)}
                  size="sm"
                  type="button"
                  variant="outline"
                  onClick={() => void save({ action: "restore" })}
                >
                  <ArchiveRestore aria-hidden className="size-4" />
                  {pending === "restore" ? "Restoring…" : "Restore"}
                </Button>
              )}
              <Button
                ref={trigger}
                className="min-h-11 text-destructive"
                disabled={Boolean(pending)}
                size="sm"
                type="button"
                variant="ghost"
                onClick={() => setPanel("erase")}
              >
                <Trash2 aria-hidden className="size-4" />
                Erase permanently
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
