"use client";

import type { ComponentProps } from "react";
import type { SourceSaveState } from "./strata-shell-model";

import { ArrowLeft, BookOpenText, Check, Cloud, CloudOff, Pencil, Save, X } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { StrataContour } from "../StrataContour";
import { StrataAssistantOpenHint } from "../StrataWorkspace";
import { useStrataEmbed } from "./strata-embed";

import { PageNavBack } from "@/components/layout/page-content-frame";
import { Button } from "@/components/third-party/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/third-party/ui/dropdown-menu";
import { Input } from "@/components/third-party/ui/input";
import { STRATA_SECTIONS } from "@/lib/schemas/gen-ui/strata-page";
import { STRATA_SECTION_ORDER } from "@/lib/schemas/strata";
import { cn } from "@/lib/utils";

export function StrataShellHeader({
  title,
  sourceId,
  pageId,
  status,
  localOnly,
  onSave,
  onRename,
  onRenaming,
}: {
  title: string;
  sourceId?: string;
  pageId: string;
  status: { download?: () => void; state: SourceSaveState; message: string };
  localOnly: boolean;
  onSave: () => Promise<boolean>;
  onRename: (value: string) => void;
  onRenaming: (editing: boolean) => void;
}) {
  const embed = useStrataEmbed();
  const router = useRouter();
  const leaving = useRef(false);
  const libraryHref = "/sandbox/prototypes/strata";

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

  const [draft, setTitleDraft] = useState<string | null>(null);

  function setDraft(value: string | null) {
    setTitleDraft(value);
    onRenaming(value !== null);
  }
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

  const controls = (
    <div className="flex min-w-0 items-center gap-inline-sm">
      {embed?.kind === "stage" && !localOnly && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-11 rounded-full"
              aria-label="Read one section"
              title="Read one section"
            >
              <BookOpenText aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="rounded-xl p-inset-sm">
            {sourceId && (
              <DropdownMenuItem
                className="min-h-11"
                onSelect={async () => {
                  if (await onSave()) embed.readSection?.("raw_text", sourceId);
                }}
              >
                This notepad
              </DropdownMenuItem>
            )}
            {STRATA_SECTION_ORDER.map((section) => (
              <DropdownMenuItem
                key={section}
                className="min-h-11"
                onSelect={async () => {
                  if (await onSave()) embed.readSection?.(section);
                }}
              >
                {STRATA_SECTIONS[section].label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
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
          status.download ? "Download unsynced draft as unencrypted JSON" : "Save now (⌘/Ctrl S)"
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
        <span role="status" className={embed ? "sr-only @2xl:not-sr-only" : undefined}>
          {label}
        </span>
      </Button>
      <StrataAssistantOpenHint />
    </div>
  );
  const titleField =
    draft === null ? (
      <h1 className="flex min-w-0 flex-1 items-center justify-between gap-inline-lg">
        <button
          className={cn(
            "organic-focus group flex min-h-11 min-w-0 max-w-full items-center gap-inline-md rounded-lg text-left font-commissioner font-light tracking-tight text-foreground",
            embed ? "text-lg @xl:text-2xl" : "text-2xl sm:text-4xl"
          )}
          aria-label={`Rename page, ${title}`}
          title={title}
          onClick={() => setDraft(title)}
          type="button"
        >
          <span className="min-w-0 truncate">{title}</span>
          <Pencil
            className={cn(
              "size-4 shrink-0 text-muted-foreground opacity-60 group-hover:opacity-100",
              embed && "hidden @sm:block"
            )}
            aria-hidden
          />
        </button>
        <StrataContour seed={pageId} className="hidden h-10 w-32 shrink-0 @3xl:block" />
      </h1>
    ) : (
      <form
        className="flex min-w-0 flex-1 items-center gap-inline-sm"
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
          className="min-h-11 min-w-0 flex-1 text-lg"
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
    );

  return (
    <header className="shrink-0 space-y-stack-sm">
      {embed ? (
        <div
          className={cn(
            "flex min-w-0 items-center gap-inline-sm",
            embed.kind === "stage" && "pr-11"
          )}
        >
          {titleField}
          {draft === null &&
            (embed.kind === "sample" ? (
              <span className="text-xs text-muted-foreground">Temporary example</span>
            ) : (
              controls
            ))}
        </div>
      ) : (
        <>
          <PageNavBack
            className="mb-0 gap-inline-sm"
            href={libraryHref}
            onNavigate={saveAndNavigate(libraryHref)}
            trailing={controls}
          >
            <span className="inline-flex min-h-11 items-center gap-inline-sm">
              <ArrowLeft className="size-4" aria-hidden />
              Strata
            </span>
          </PageNavBack>

          {titleField}
        </>
      )}
      {failed && (
        <p className="text-sm text-destructive" role="alert">
          {status.message}
        </p>
      )}
    </header>
  );
}
