"use client";

import type { SourceSaveState } from "./strata-shell-model";

import { ArrowLeft, Check, Cloud, CloudOff, Pencil, Save, X } from "lucide-react";
import { useCallback, useRef, useState } from "react";

import { StrataContour } from "../StrataContour";
import { StrataAssistantOpenHint } from "../StrataWorkspace";

import { PageNavBack } from "@/components/layout/page-content-frame";
import { Button } from "@/components/third-party/ui/button";
import { Input } from "@/components/third-party/ui/input";
import { cn } from "@/lib/utils";

export function StrataShellHeader({
  title,
  pageId,
  status,
  localOnly,
  onSave,
  onRename,
}: {
  title: string;
  pageId: string;
  status: { state: SourceSaveState; message: string };
  localOnly: boolean;
  onSave: () => void;
  onRename: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const returnFocus = useRef(false);
  const closeRename = useCallback(() => {
    returnFocus.current = true;
    setDraft(null);
  }, []);
  const focusTitle = useCallback((input: HTMLInputElement | null) => {
    if (input) {
      input.focus();
      input.select();
    }
  }, []);
  // Focus goes back to the title when the edit closes, not to the top of the page.
  const restoreTitle = useCallback((button: HTMLButtonElement | null) => {
    if (button && returnFocus.current) {
      returnFocus.current = false;
      button.focus();
    }
  }, []);
  // Escape cancels from anywhere in the form, and after a click on the page dropped focus to the
  // body. Any other focused control keeps its own Escape. Capture runs before the docked
  // assistant's Escape, so one press closes only the rename.
  const cancelOnEscape = useCallback(
    (form: HTMLFormElement | null) => {
      if (!form) return;
      const onKeyDown = (event: KeyboardEvent) => {
        const target = event.target as Node;

        if (event.key !== "Escape" || isComposing(event)) return;
        if (target !== document.body && !form.contains(target)) return;
        event.preventDefault();
        closeRename();
      };

      window.addEventListener("keydown", onKeyDown, true);

      return () => window.removeEventListener("keydown", onKeyDown, true);
    },
    [closeRename]
  );
  const failed = status.state === "error";
  const Storage = localOnly ? CloudOff : Cloud;
  const label = failed ? "Retry save" : status.message || (localOnly ? "On this device" : "Synced");

  return (
    <header className="shrink-0 space-y-stack-sm">
      <PageNavBack
        className="mb-0 gap-inline-sm"
        href="/sandbox/prototypes/strata"
        trailing={
          <div className="flex min-w-0 items-center gap-inline-sm">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={cn(
                "min-h-11 rounded-full text-xs text-muted-foreground",
                failed && "text-destructive"
              )}
              onClick={onSave}
              title="Save now (⌘/Ctrl S)"
              aria-label={failed ? "Retry save" : "Save now"}
            >
              {failed ? <Save aria-hidden /> : <Storage aria-hidden />}
              <span role="status">{label}</span>
            </Button>
            <StrataAssistantOpenHint />
          </div>
        }
      >
        <span className="inline-flex min-h-11 items-center gap-inline-sm">
          <ArrowLeft className="size-4" aria-hidden />
          Strata
        </span>
      </PageNavBack>
      {draft === null ? (
        <h1 className="flex min-w-0 items-center justify-between gap-inline-lg">
          <button
            ref={restoreTitle}
            className="organic-focus group flex min-h-11 min-w-0 max-w-full items-center gap-inline-md rounded-lg text-left font-commissioner text-2xl font-light tracking-tight text-foreground sm:text-4xl"
            aria-label={`Rename page, ${title}`}
            title={title}
            onClick={() => setDraft(title)}
            type="button"
          >
            <span className="min-w-0 truncate">{title}</span>
            <Pencil
              className="size-4 shrink-0 text-muted-foreground opacity-60 group-hover:opacity-100"
              aria-hidden
            />
          </button>
          <StrataContour seed={pageId} small className="hidden h-10 w-32 shrink-0 @3xl:block" />
        </h1>
      ) : (
        <form
          ref={cancelOnEscape}
          className="flex items-center gap-inline-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim()) {
              onRename(draft);
              closeRename();
            }
          }}
        >
          <Input
            ref={focusTitle}
            aria-label="Page title"
            maxLength={255}
            className="min-h-11 flex-1 text-lg"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && isComposing(e.nativeEvent)) e.preventDefault();
            }}
          />
          <Button
            aria-label="Save title"
            type="submit"
            variant="outline"
            className="size-11"
            disabled={!draft.trim()}
          >
            <Check />
          </Button>
          <Button
            aria-label="Cancel rename"
            type="button"
            variant="ghost"
            className="size-11"
            onClick={closeRename}
          >
            <X />
          </Button>
        </form>
      )}
      {failed && (
        <p className="text-sm text-destructive" role="alert">
          {status.message}
        </p>
      )}
    </header>
  );
}

/** Escape and Enter belong to the IME while it composes. Safari reports that only as keyCode 229. */
function isComposing(event: KeyboardEvent) {
  return event.isComposing || event.keyCode === 229;
}
