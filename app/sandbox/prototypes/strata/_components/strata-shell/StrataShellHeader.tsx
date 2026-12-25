"use client";

import type { ComponentProps } from "react";
import type { SourceSaveState } from "./strata-shell-model";

import { ArrowLeft, Check, Cloud, CloudOff, Pencil, Save, X } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { StrataContour } from "../StrataContour";
import { StrataAssistantOpenHint } from "../StrataWorkspace";

import { PageNavBack } from "@/components/layout/page-content-frame";
import { Button } from "@/components/third-party/ui/button";
import { Input } from "@/components/third-party/ui/input";
import { JEV_STAGE_PATH, strataHref, type StrataSurface } from "@/lib/strata/routes";
import { cn } from "@/lib/utils";

export function StrataShellHeader({
  surface,
  title,
  pageId,
  status,
  localOnly,
  onSave,
  onRename,
}: {
  surface: StrataSurface;
  title: string;
  pageId: string;
  status: { download?: () => void; state: SourceSaveState; message: string };
  localOnly: boolean;
  onSave: () => Promise<boolean>;
  onRename: (value: string) => void;
}) {
  const router = useRouter();
  const leaving = useRef(false);
  const libraryHref = strataHref(surface);
  const otherHref = strataHref(surface === "stage" ? "standalone" : "stage", pageId);

  const saveAndNavigate =
    (href: string): ComponentProps<typeof Link>["onNavigate"] =>
    async (event) => {
      event.preventDefault();
      if (leaving.current) return;
      leaving.current = true;
      const currentHref = window.location.href;

      try {
        if ((await onSave()) && window.location.href === currentHref) router.push(href);
      } finally {
        leaving.current = false;
      }
    };

  const [draft, setDraft] = useState<string | null>(null);
  const focusTitle = useCallback((input: HTMLInputElement | null) => {
    if (input) {
      input.focus();
      input.select();
    }
  }, []);
  const failed = status.state === "error";
  const Storage = localOnly ? CloudOff : Cloud;
  const label = status.download
    ? "Download draft"
    : failed
      ? "Retry save"
      : status.message || (localOnly ? "On this device" : "Synced");

  return (
    <header className="shrink-0 space-y-stack-sm">
      <PageNavBack
        className="mb-0 gap-inline-sm"
        href={libraryHref}
        onNavigate={saveAndNavigate(libraryHref)}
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
              onClick={status.download ?? onSave}
              title={
                status.download
                  ? "Download unsynced draft as unencrypted JSON"
                  : "Save now (⌘/Ctrl S)"
              }
              aria-label={
                status.download
                  ? "Download draft as unencrypted JSON"
                  : failed
                    ? "Retry save"
                    : "Save now"
              }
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
      <nav aria-label="Workspace" className="flex flex-wrap items-center gap-inline-md">
        {surface === "stage" && (
          <Link
            href={JEV_STAGE_PATH}
            onNavigate={saveAndNavigate(JEV_STAGE_PATH)}
            className="organic-focus inline-flex min-h-11 items-center text-sm text-muted-foreground"
          >
            Back to Stage
          </Link>
        )}
        <Link
          href={otherHref}
          prefetch={false}
          onNavigate={saveAndNavigate(otherHref)}
          className="organic-focus inline-flex min-h-11 items-center text-sm text-muted-foreground"
        >
          {surface === "stage" ? "Open standalone" : "Open in Stage"}
        </Link>
      </nav>
      {draft === null ? (
        <h1 className="flex min-w-0 items-center justify-between gap-inline-lg">
          <button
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
          <StrataContour seed={pageId} className="hidden h-10 w-32 shrink-0 @3xl:block" />
        </h1>
      ) : (
        <form
          className="flex items-center gap-inline-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim()) {
              onRename(draft);
              setDraft(null);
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
              if (e.key === "Escape") setDraft(null);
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
            onClick={() => setDraft(null)}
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
