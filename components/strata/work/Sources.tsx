"use client";

import type { WorkSource } from "@/lib/strata/work/sources";
import type { Draft } from "@/lib/strata/work/document";

import { useState } from "react";
import { ChevronDown, ExternalLink, Plus } from "lucide-react";

import { Action, actions, disclosure, muted, panel } from "./controls";

import { originHref, withoutSource } from "@/lib/strata/work/sources";

export function SourceText({ source }: { source: WorkSource }) {
  const { clip, url } = source;

  return (
    <div className="min-w-0 space-y-stack-sm text-sm">
      {source.text && (
        <p className="max-h-64 overflow-auto whitespace-pre-wrap leading-relaxed wrap-anywhere">
          {source.text}
        </p>
      )}
      {clip && (
        <a
          className="organic-focus inline-flex min-h-11 items-center gap-inline-sm rounded-lg underline underline-offset-4"
          href={originHref(clip.origin)}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open {clip.origin.kind === "chat" ? "conversation" : "branch"}
          <ExternalLink className="size-4" aria-hidden />
        </a>
      )}
      {clip?.links.length ? <p className={muted}>Links from the original</p> : null}
      {(clip?.links ?? (url ? [{ title: url, url }] : [])).map((link, i) => (
        <a
          key={i}
          className="organic-focus block min-h-11 rounded-lg underline underline-offset-4 wrap-anywhere"
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {link.title || link.url}
        </a>
      ))}
    </div>
  );
}

export function Sources({
  sources,
  value,
  onDraft,
  onAdd,
  onRemove,
}: {
  sources: WorkSource[];
  value?: Draft;
  onDraft?: (next: Draft) => void;
  onRemove: (id: string) => void;
  onAdd: () => void;
}) {
  const [forget, setForget] = useState<string>();
  const missing = value?.sourceIds.filter((id) => !sources.some((s) => s.id === id)) ?? [];

  return (
    <section className={panel} aria-label="Page material">
      <h3 className="font-medium">Page material · {sources.length}</h3>
      {onDraft && (
        <p className={muted}>
          Check sources to link them to this version. Linking sends nothing to a model.
        </p>
      )}
      {!sources.length && (
        <p className={muted}>
          Keep notes, web research or an excerpt from a conversation close by.
        </p>
      )}
      {sources.map((source) => (
        <div key={source.id} className="space-y-stack-xs border-t border-border/70 pt-stack-sm">
          <div className="flex min-w-0 items-center gap-inline-sm">
            {onDraft && value && (
              <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center">
                <input
                  className="organic-focus size-5 accent-foreground"
                  type="checkbox"
                  aria-label={`Link ${source.title}`}
                  checked={value.sourceIds.includes(source.id)}
                  onChange={(e) =>
                    onDraft(
                      e.target.checked
                        ? { ...value, sourceIds: [...value.sourceIds, source.id] }
                        : withoutSource(value, source.id)
                    )
                  }
                />
              </label>
            )}
            <details className="min-w-0 flex-1">
              <summary className={disclosure}>
                <span className="min-w-0 wrap-anywhere">
                  <span className="block text-xs font-normal text-muted-foreground">
                    {source.type}
                    {value?.sourceIds.includes(source.id) ? " · Linked" : ""}
                  </span>
                  {source.title}
                </span>
                <ChevronDown className="size-4 shrink-0" aria-hidden />
              </summary>
              <SourceText source={source} />
              {source.clip &&
                (forget === source.id ? (
                  <div className="space-y-stack-sm">
                    <p className={muted}>
                      Remove this excerpt and its linked quotes from all versions? Any text already
                      used in your work stays.
                    </p>
                    <div className={actions}>
                      <Action
                        onClick={() => {
                          onRemove(source.id);
                          setForget(undefined);
                        }}
                      >
                        Remove excerpt
                      </Action>
                      <Action variant="ghost" onClick={() => setForget(undefined)}>
                        Cancel
                      </Action>
                    </div>
                  </div>
                ) : (
                  <Action variant="ghost" onClick={() => setForget(source.id)}>
                    Unlink and remove
                  </Action>
                ))}
            </details>
          </div>
        </div>
      ))}
      {missing.length > 0 && <p className={muted}>A linked source is no longer on this page.</p>}
      {value?.evidence.map((item, index) => {
        const source = sources.find((s) => s.id === item.sourceId);

        return (
          <blockquote
            key={index}
            className="space-y-stack-xs border-l pl-inset-md text-sm wrap-anywhere"
          >
            <p>“{item.quote}”</p>
            <p className={muted}>
              {source?.title ?? "Source unavailable"}
              {source && !source.text.includes(item.quote) ? " · Text has changed" : ""}
            </p>
            {item.note && <p>{item.note}</p>}
          </blockquote>
        );
      })}
      <Action onClick={onAdd}>
        <Plus aria-hidden />
        Add sources
      </Action>
    </section>
  );
}
